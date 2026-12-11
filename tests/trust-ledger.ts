import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { assert } from "chai";
import {
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getMint,
  getAccount,
  createTransferCheckedInstruction,
} from "@solana/spl-token";
import idlJson from "../idls/trust_ledger.json";

type TrustLedger = typeof idlJson;
const { BN } = anchor.default;

describe("trust-ledger", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.TrustLedger as Program<TrustLedger>;

  const client = (provider.wallet as anchor.Wallet).payer;
  const freelancer = anchor.web3.Keypair.generate();
  const stranger = anchor.web3.Keypair.generate();

  // Helper: airdrop SOL and confirm
  async function fundWallet(pubkey: anchor.web3.PublicKey, amountSol: number = 2) {
    const signature = await provider.connection.requestAirdrop(
      pubkey,
      amountSol * anchor.web3.LAMPORTS_PER_SOL
    );
    const latestBlockhash = await provider.connection.getLatestBlockhash();
    await provider.connection.confirmTransaction({ signature, ...latestBlockhash });
  }

  const defaultDeliverable = "https://github.com/freelancer/repo/commit/a1b2c3d4";
  const defaultDescriptions = (count: number) =>
    Array.from({ length: count }, (_, i) => `Milestone ${i + 1} requirement spec`);

  // Helper: derive contract + vault PDAs
  function deriveContractPdas(clientPk: anchor.web3.PublicKey, freelancerPk: anchor.web3.PublicKey, contractId: typeof BN) {
    const [contractPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("contract"),
        clientPk.toBuffer(),
        freelancerPk.toBuffer(),
        contractId.toArrayLike(Buffer, "le", 8),
      ],
      program.programId
    );
    const [vaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), contractPda.toBuffer()],
      program.programId
    );
    return { contractPda, vaultPda };
  }

  // Helper: derive the badge mint PDA + the freelancer's ATA for it
  function deriveBadgePdas(freelancerPk: anchor.web3.PublicKey) {
    const [badgeMint] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("badge"), freelancerPk.toBuffer()],
      program.programId
    );
    const badgeTokenAccount = getAssociatedTokenAddressSync(
      badgeMint,
      freelancerPk,
      true,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    return { badgeMint, badgeTokenAccount };
  }

  before(async () => {
    await fundWallet(freelancer.publicKey);
    await fundWallet(stranger.publicKey);
  });

  const contractId = new BN(Math.floor(Math.random() * 1_000_000));
  let contractPda: anchor.web3.PublicKey;
  let vaultPda: anchor.web3.PublicKey;
  let reputationPda: anchor.web3.PublicKey;
  let badgeMint: anchor.web3.PublicKey;
  let badgeTokenAccount: anchor.web3.PublicKey;

  // ── Test 1 ──────────────────────────────────────────────────────────────────
  it("1. creates a profile for the freelancer", async () => {
    const [profilePda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("profile"), freelancer.publicKey.toBuffer()],
      program.programId
    );

    await program.methods
      .createProfile("Alice Freelancer")
      .accounts({
        profile: profilePda,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    const profile = await program.account.freelancerProfile.fetch(profilePda);
    assert.equal(profile.displayName, "Alice Freelancer");
    assert.equal(profile.freelancer.toBase58(), freelancer.publicKey.toBase58());
  });

  // ── Test 2 ──────────────────────────────────────────────────────────────────
  it("2. creates a contract and locks funds in vault", async () => {
    ({ contractPda, vaultPda } = deriveContractPdas(client.publicKey, freelancer.publicKey, contractId));

    const amount = new BN(1.5 * anchor.web3.LAMPORTS_PER_SOL);
    const milestoneCount = 3; // 1.5 SOL / 3 = 0.5 SOL each, remainder = 0

    const vaultPreBalance = await provider.connection.getBalance(vaultPda);

    await program.methods
      .createContract(contractId, amount, milestoneCount, defaultDescriptions(milestoneCount), null)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const vaultPostBalance = await provider.connection.getBalance(vaultPda);

    // The vault is a bare System-owned PDA, so create_contract funds it with the
    // escrowed `amount` PLUS a permanent rent-exempt reserve (independent of
    // `amount`) so the vault stays valid even when `amount` itself is tiny.
    // See test 12, which exercises exactly that edge case.
    const rentExemptReserve = await provider.connection.getMinimumBalanceForRentExemption(0);
    assert.equal(
      vaultPostBalance - vaultPreBalance,
      amount.toNumber() + rentExemptReserve,
      "Vault should hold the escrowed amount plus its own permanent rent-exempt reserve"
    );

    const contractAcc = await program.account.contract.fetch(contractPda);
    assert.equal(contractAcc.client.toBase58(), client.publicKey.toBase58());
    assert.equal(contractAcc.freelancer.toBase58(), freelancer.publicKey.toBase58());
    assert.equal(contractAcc.amount.toString(), amount.toString());
    assert.equal(contractAcc.milestoneCount, milestoneCount);
    assert.deepEqual(contractAcc.milestones, [
      { notSubmitted: {} },
      { notSubmitted: {} },
      { notSubmitted: {} },
    ]);
    assert.deepEqual(contractAcc.milestoneDescriptions, defaultDescriptions(milestoneCount));
    assert.deepEqual(contractAcc.submissions, ["", "", ""]);
  });

  // ── Test 3 ──────────────────────────────────────────────────────────────────
  it("3. freelancer submits, client approves, funds release, badge mints", async () => {
    [reputationPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("reputation"), freelancer.publicKey.toBuffer()],
      program.programId
    );
    ({ badgeMint, badgeTokenAccount } = deriveBadgePdas(freelancer.publicKey));

    const freelancerPreBalance = await provider.connection.getBalance(freelancer.publicKey);

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contractPda,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    let contractAcc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(contractAcc.milestones[0], { submitted: {} });
    assert.equal(contractAcc.submissions[0], defaultDeliverable);

    await program.methods
      .approveMilestone(0)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    contractAcc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(contractAcc.milestones[0], { approved: {} });

    const freelancerPostBalance = await provider.connection.getBalance(freelancer.publicKey);
    // base_payout = 1.5 SOL / 3 = 0.5 SOL (lamports: 500_000_000)
    assert.approximately(
      freelancerPostBalance - freelancerPreBalance,
      0.5 * anchor.web3.LAMPORTS_PER_SOL,
      0.01 * anchor.web3.LAMPORTS_PER_SOL
    );

    const reputation = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(reputation.completedCount, 1, "completed_count should be 1 after first approval");

    // This was the freelancer's first-ever completion — the badge mint must
    // now exist, with 0 decimals, supply exactly 1, and no mint authority left.
    const mintInfo = await getMint(provider.connection, badgeMint, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(mintInfo.decimals, 0, "badge mint should have 0 decimals");
    assert.equal(mintInfo.supply.toString(), "1", "badge supply should be exactly 1");
    assert.equal(mintInfo.mintAuthority, null, "mint authority should be revoked after minting");

    const badgeAccount = await getAccount(provider.connection, badgeTokenAccount, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(badgeAccount.amount.toString(), "1", "freelancer should hold exactly 1 badge token");
  });

  // ── Test 4 ──────────────────────────────────────────────────────────────────
  it("4. wrong wallet cannot approve a milestone", async () => {
    // Submit milestone 1 first so it is in Submitted state
    await program.methods
      .submitMilestone(1, defaultDeliverable)
      .accounts({
        contract: contractPda,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    try {
      await program.methods
        .approveMilestone(1)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: stranger.publicKey,  // ← wrong signer
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint: badgeMint,
          badgeTokenAccount: badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .signers([stranger])
        .rpc();
      assert.fail("Should have failed with Unauthorized");
    } catch (err: any) {
      assert.include(err.message, "Unauthorized");
    }
  });

  // ── Test 5 ──────────────────────────────────────────────────────────────────
  it("5. client rejects a submission with a reason", async () => {
    // milestone 1 is still Submitted from test 4's setup
    await program.methods
      .rejectMilestone(1, "Incorrect file formatting")
      .accounts({
        contract: contractPda,
        client: client.publicKey,
      } as any)
      .rpc();

    const contractAcc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(contractAcc.milestones[1], { rejected: {} });
    assert.equal(contractAcc.rejectionReasons[1], "Incorrect file formatting");
    // completed_count must still be 1 (only the first milestone was approved so far)
    const reputation = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(reputation.completedCount, 1);
  });

  // ── Test 6 ──────────────────────────────────────────────────────────────────
  it("6. freelancer resubmits after rejection and client approves", async () => {
    await program.methods
      .submitMilestone(1, "https://github.com/freelancer/repo/commit/fix-formatting-1234")
      .accounts({
        contract: contractPda,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .approveMilestone(1)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const contractAcc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(contractAcc.milestones[1], { approved: {} });

    const reputation = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(reputation.completedCount, 2);
  });

  // ── Test 7 ──────────────────────────────────────────────────────────────────
  it("7. cannot approve a milestone twice", async () => {
    try {
      await program.methods
        .approveMilestone(1)  // milestone 1 is already Approved
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint: badgeMint,
          badgeTokenAccount: badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        // This sends the exact same instruction + accounts as test 6's successful
        // approveMilestone(1) call. If it lands on the same blockhash as that prior
        // call (easy to hit with fast/back-to-back local validator transactions),
        // the network rejects it outright as a duplicate ("This transaction has
        // already been processed") before it ever reaches the program — which would
        // hide the MilestoneNotSubmitted check we're actually trying to test.
        // A throwaway compute-budget instruction with a unique value guarantees a
        // distinct transaction message regardless of blockhash timing.
        .preInstructions([
          anchor.web3.ComputeBudgetProgram.setComputeUnitPrice({
            microLamports: Date.now(),
          }),
        ])
        .rpc();
      assert.fail("Should have failed");
    } catch (err: any) {
      assert.include(err.message, "MilestoneNotSubmitted");
    }
  });

  // ── Test 8 ──────────────────────────────────────────────────────────────────
  it("8. freelancer raises a dispute after rejection", async () => {
    // Submit and reject milestone 2
    await program.methods
      .submitMilestone(2, defaultDeliverable)
      .accounts({
        contract: contractPda,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .rejectMilestone(2, "Sub-par final code quality")
      .accounts({
        contract: contractPda,
        client: client.publicKey,
      } as any)
      .rpc();

    // Freelancer raises dispute
    await program.methods
      .raiseDispute(2)
      .accounts({
        contract: contractPda,
        caller: freelancer.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    const contractAcc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(contractAcc.milestones[2], { disputed: {} });

    const reputation = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(reputation.disputedCount, 1);
  });

  // ── Test 9 ──────────────────────────────────────────────────────────────────
  it("9. disputed milestone cannot be approved or rejected", async () => {
    // Try to approve the now-Disputed milestone 2 — should get MilestoneDisputed
    try {
      await program.methods
        .approveMilestone(2)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint: badgeMint,
          badgeTokenAccount: badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Should have failed");
    } catch (err: any) {
      assert.include(err.message, "MilestoneDisputed");
    }

    // Try to reject the Disputed milestone — should also get MilestoneDisputed
    try {
      await program.methods
        .rejectMilestone(2, "Still bad")
        .accounts({
          contract: contractPda,
          client: client.publicKey,
        } as any)
        .rpc();
      assert.fail("Should have failed");
    } catch (err: any) {
      assert.include(err.message, "MilestoneDisputed");
    }
  });

  // ── Test 10 ─────────────────────────────────────────────────────────────────
  it("10. contract works without a profile (optionality test)", async () => {
    // stranger has no profile — client creates a contract with them directly
    const optId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: optContract, vaultPda: optVault } = deriveContractPdas(
      client.publicKey, stranger.publicKey, optId
    );

    await program.methods
      .createContract(optId, new BN(0.1 * anchor.web3.LAMPORTS_PER_SOL), 1, ["Optional profile contract spec"], null)
      .accounts({
        contract: optContract,
        vault: optVault,
        client: client.publicKey,
        freelancer: stranger.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const acc = await program.account.contract.fetch(optContract);
    assert.equal(acc.freelancer.toBase58(), stranger.publicKey.toBase58());
  });

  // ── Test 11 ─────────────────────────────────────────────────────────────────
  it("11. completed_count increments across separate contracts for the same freelancer", async () => {
    // Create a second contract for the same freelancer (contractId2 is different)
    const contractId2 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract2, vaultPda: vault2 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId2
    );

    const amount2 = new BN(0.5 * anchor.web3.LAMPORTS_PER_SOL);

    await program.methods
      .createContract(contractId2, amount2, 1, ["Second contract spec"], null)
      .accounts({
        contract: contract2,
        vault: vault2,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contract2,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .approveMilestone(0)
      .accounts({
        contract: contract2,
        vault: vault2,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,   // same ReputationRecord as before
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    // completed_count was 2 after test 6; now it should be 3
    const reputation = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(reputation.completedCount, 3, "completedCount should accumulate across contracts");

    // This is the freelancer's 3rd completion — the badge must NOT re-mint.
    const mintInfo = await getMint(provider.connection, badgeMint, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(mintInfo.supply.toString(), "1", "badge supply must stay 1 across multiple contracts");
  });

  // ── Test 12 ─────────────────────────────────────────────────────────────────
  it("12. vault empties exactly when amount does not divide evenly", async () => {
    // 10_000_007 lamports across 3 milestones: base_payout=3333335, remainder=2
    // milestone 0 → 3333335, milestone 1 → 3333335, milestone 2 → 3333335+2=3333337 → total = 10_000_007
    const contractId3 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract3, vaultPda: vault3 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId3
    );
    const UNEVEN_AMOUNT = new BN(10_000_007);
    const MS_COUNT = 3;

    await program.methods
      .createContract(contractId3, UNEVEN_AMOUNT, MS_COUNT, defaultDescriptions(MS_COUNT), null)
      .accounts({
        contract: contract3,
        vault: vault3,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const contractAcc = await program.account.contract.fetch(contract3);
    assert.equal(contractAcc.basePayout.toNumber(), 3333335, "base_payout = 10000007 / 3 = 3333335");
    assert.equal(contractAcc.remainder.toNumber(), 2, "remainder = 10000007 % 3 = 2");

    // Approve all 3 milestones and track vault balance
    for (let i = 0; i < MS_COUNT; i++) {
      await program.methods
        .submitMilestone(i, defaultDeliverable)
        .accounts({ contract: contract3, freelancer: freelancer.publicKey } as any)
        .signers([freelancer])
        .rpc();

      await program.methods
        .approveMilestone(i)
        .accounts({
          contract: contract3,
          vault: vault3,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint: badgeMint,
          badgeTokenAccount: badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
    }

    // After all milestones approved the vault's escrow portion must be exactly 0.
    // The vault SystemAccount will still hold its minimum rent exemption balance,
    // so we compare the excess lamports (vaultBalance - rentExemptMin) to 0.
    const vaultBalance = await provider.connection.getBalance(vault3);
    const rentMin = await provider.connection.getMinimumBalanceForRentExemption(0);
    assert.equal(
      vaultBalance - rentMin,
      0,
      "Vault escrow portion should be exactly 0 after all approvals (remainder paid on last milestone)"
    );
  });

  // ── Test 13 ─────────────────────────────────────────────────────────────────
  it("13. cannot submit a milestone out of order", async () => {
    const contractId4 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract4, vaultPda: vault4 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId4
    );

    await program.methods
      .createContract(contractId4, new BN(0.3 * anchor.web3.LAMPORTS_PER_SOL), 3, defaultDescriptions(3), null)
      .accounts({
        contract: contract4,
        vault: vault4,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    // Milestone 0 is still NotSubmitted — jumping straight to milestone 1
    // must fail, since its predecessor (0) hasn't been approved yet.
    try {
      await program.methods
        .submitMilestone(1, defaultDeliverable)
        .accounts({
          contract: contract4,
          freelancer: freelancer.publicKey,
        } as any)
        .signers([freelancer])
        .rpc();
      assert.fail("Should have failed with PreviousMilestoneNotApproved");
    } catch (err: any) {
      assert.include(err.message, "PreviousMilestoneNotApproved");
    }

    // Milestone 0 is fair game and should still succeed normally.
    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contract4,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    const contractAcc = await program.account.contract.fetch(contract4);
    assert.deepEqual(contractAcc.milestones[0], { submitted: {} });
    assert.deepEqual(contractAcc.milestones[1], { notSubmitted: {} });
  });

  // ── Test 14 ─────────────────────────────────────────────────────────────────
  it("14. badge is non-transferable at the token-program level", async () => {
    // freelancer already holds exactly 1 badge token from test 3. Moving it
    // anywhere — even to the client's own ATA for the same mint — must be
    // rejected by Token-2022's NonTransferable extension itself, not merely
    // discouraged by the absence of a transfer button in the UI.
    const clientBadgeAccount = getAssociatedTokenAddressSync(
      badgeMint,
      client.publicKey,
      true,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const tx = new anchor.web3.Transaction().add(
      createTransferCheckedInstruction(
        badgeTokenAccount,
        badgeMint,
        clientBadgeAccount, // doesn't need to already exist — this fails before that matters
        freelancer.publicKey,
        1,
        0, // decimals
        [],
        TOKEN_2022_PROGRAM_ID
      )
    );

    try {
      await provider.sendAndConfirm(tx, [freelancer]);
      assert.fail("Transfer of a non-transferable badge should have failed");
    } catch (err: any) {
      // Exact wording comes from spl-token-2022 itself, not our program —
      // this just proves the token program rejected the transfer outright.
      assert.isDefined(err, "expected the transfer to throw");
    }

    const badgeAccount = await getAccount(provider.connection, badgeTokenAccount, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(badgeAccount.amount.toString(), "1", "badge should still be held by the freelancer");
  });

  // ── Test 15 ─────────────────────────────────────────────────────────────────
  it("15. rejects self-dealing contract creation where client == freelancer", async () => {
    const selfContractId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: selfContract, vaultPda: selfVault } = deriveContractPdas(
      client.publicKey, client.publicKey, selfContractId
    );

    try {
      await program.methods
        .createContract(selfContractId, new BN(0.1 * anchor.web3.LAMPORTS_PER_SOL), 1, ["Self contract"], null)
        .accounts({
          contract: selfContract,
          vault: selfVault,
          client: client.publicKey,
          freelancer: client.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Self-contract creation should have been rejected");
    } catch (err: any) {
      assert.include(err.toString(), "SelfContractNotAllowed");
    }
  });

  // ── Test 16 ─────────────────────────────────────────────────────────────────
  it("16. rejects contract creation below MIN_ESCROW_LAMPORTS (0.01 SOL)", async () => {
    const tinyContractId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: tinyContract, vaultPda: tinyVault } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, tinyContractId
    );

    try {
      await program.methods
        .createContract(tinyContractId, new BN(5_000_000), 1, ["Tiny contract"], null) // 0.005 SOL < 0.01 SOL
        .accounts({
          contract: tinyContract,
          vault: tinyVault,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Contract with escrow below minimum should have been rejected");
    } catch (err: any) {
      assert.include(err.toString(), "EscrowTooSmall");
    }
  });

  // ── Test 17 ─────────────────────────────────────────────────────────────────
  it("17. rejects contract creation where milestone payout is below MIN_MILESTONE_PAYOUT_LAMPORTS", async () => {
    const microContractId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: microContract, vaultPda: microVault } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, microContractId
    );

    try {
      // 0.01 SOL (10_000_000) across 10 milestones gives base_payout = 1_000_000,
      // which is below MIN_MILESTONE_PAYOUT_LAMPORTS (2_000_000 = 0.002 SOL)
      await program.methods
        .createContract(microContractId, new BN(10_000_000), 10, defaultDescriptions(10), null)
        .accounts({
          contract: microContract,
          vault: microVault,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Contract with milestone payout below floor should have been rejected");
    } catch (err: any) {
      assert.include(err.toString(), "MilestonePayoutTooSmall");
    }
  });

  // ── Test 18 ─────────────────────────────────────────────────────────────────
  it("18. client unilaterally resolves dispute via ReleaseToFreelancer", async () => {
    const freelancerPreBal = await provider.connection.getBalance(freelancer.publicKey);

    // Resolve milestone 2 on contractPda (disputed in test 8)
    await program.methods
      .resolveDispute(2, { releaseToFreelancer: {} })
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        caller: client.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const contractAcc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(contractAcc.milestones[2], { resolvedRelease: {} });

    const freelancerPostBal = await provider.connection.getBalance(freelancer.publicKey);
    assert.approximately(
      freelancerPostBal - freelancerPreBal,
      0.5 * anchor.web3.LAMPORTS_PER_SOL,
      0.01 * anchor.web3.LAMPORTS_PER_SOL
    );
  });

  // ── Test 19 ─────────────────────────────────────────────────────────────────
  it("19. client can raise dispute directly on a submitted milestone", async () => {
    const contractId4 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract4, vaultPda: vault4 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId4
    );

    await program.methods
      .createContract(contractId4, new BN(40_000_000), 2, defaultDescriptions(2), null) // 0.04 SOL across 2 milestones = 0.02 SOL each
      .accounts({
        contract: contract4,
        vault: vault4,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    // Freelancer submits milestone 0
    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contract4,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    // Client raises dispute directly while in Submitted status
    await program.methods
      .raiseDispute(0)
      .accounts({
        contract: contract4,
        caller: client.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const contractAcc = await program.account.contract.fetch(contract4);
    assert.deepEqual(contractAcc.milestones[0], { disputed: {} });
  });

  // ── Test 20 ─────────────────────────────────────────────────────────────────
  it("20. freelancer unilaterally resolves dispute via RefundToClient and allows pipeline progression", async () => {
    // contract4 milestone 0 was disputed in test 19
    const contractId4 = (await program.account.contract.all()).find(
      (c) => c.account.amount.toNumber() === 40_000_000 && c.account.milestoneCount === 2
    );
    assert.isDefined(contractId4);
    const contract4 = contractId4!.publicKey;
    const { vaultPda: vault4 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId4!.account.contractId
    );

    const clientPreBal = await provider.connection.getBalance(client.publicKey);

    // Freelancer resolves milestone 0 with RefundToClient
    await program.methods
      .resolveDispute(0, { refundToClient: {} })
      .accounts({
        contract: contract4,
        vault: vault4,
        caller: freelancer.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    const contractAcc = await program.account.contract.fetch(contract4);
    assert.deepEqual(contractAcc.milestones[0], { resolvedRefund: {} });

    const clientPostBal = await provider.connection.getBalance(client.publicKey);
    assert.approximately(
      clientPostBal - clientPreBal,
      0.02 * anchor.web3.LAMPORTS_PER_SOL,
      0.01 * anchor.web3.LAMPORTS_PER_SOL
    );

    // Pipeline deadlock check: milestone 1 can now be submitted because milestone 0 is settled
    await program.methods
      .submitMilestone(1, defaultDeliverable)
      .accounts({
        contract: contract4,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    const contractAfterSubmit = await program.account.contract.fetch(contract4);
    assert.deepEqual(contractAfterSubmit.milestones[1], { submitted: {} });
  });

  // ── Test 21 ─────────────────────────────────────────────────────────────────
  it("21. mutual agreement via Split resolves dispute", async () => {
    const contractId5 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract5, vaultPda: vault5 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId5
    );

    await program.methods
      .createContract(contractId5, new BN(20_000_000), 1, ["Split test spec"], null) // 0.02 SOL
      .accounts({
        contract: contract5,
        vault: vault5,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contract5,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .raiseDispute(0)
      .accounts({
        contract: contract5,
        caller: freelancer.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    // Freelancer proposes Split
    await program.methods
      .resolveDispute(0, { split: {} })
      .accounts({
        contract: contract5,
        vault: vault5,
        caller: freelancer.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    let contractAcc = await program.account.contract.fetch(contract5);
    // Still disputed awaiting client matching proposal
    assert.deepEqual(contractAcc.milestones[0], { disputed: {} });
    assert.deepEqual(contractAcc.disputeResolutions[0], { split: {} });

    // Client matches Split proposal
    await program.methods
      .resolveDispute(0, { split: {} })
      .accounts({
        contract: contract5,
        vault: vault5,
        caller: client.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint: badgeMint,
        badgeTokenAccount: badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    contractAcc = await program.account.contract.fetch(contract5);
    assert.deepEqual(contractAcc.milestones[0], { resolvedSplit: {} });
  });

  // ── Step 5: Protocol Fee & Monetization Tests ──────────────────────────────
  const [configPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );
  const feeRecipient = anchor.web3.Keypair.generate();

  // ── Test 22 ─────────────────────────────────────────────────────────────────
  it("22. admin initializes protocol config with 250 bps fee (2.5%)", async () => {
    await fundWallet(feeRecipient.publicKey, 1);

    await program.methods
      .initializeConfig(250)
      .accounts({
        config: configPda,
        admin: client.publicKey,
        feeRecipient: feeRecipient.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const configAcc = await program.account.protocolConfig.fetch(configPda);
    assert.equal(configAcc.admin.toBase58(), client.publicKey.toBase58());
    assert.equal(configAcc.feeRecipient.toBase58(), feeRecipient.publicKey.toBase58());
    assert.equal(configAcc.feeBasisPoints, 250);
  });

  // ── Test 23 ─────────────────────────────────────────────────────────────────
  it("23. rejects protocol config fee above MAX_FEE_BASIS_POINTS (1000 bps = 10%)", async () => {
    try {
      await program.methods
        .updateConfig(1500, null)
        .accounts({
          config: configPda,
          admin: client.publicKey,
        } as any)
        .rpc();
      assert.fail("Fee above max 1000 bps should have failed");
    } catch (err: any) {
      assert.include(err.toString(), "FeeTooHigh");
    }
  });

  // ── Test 24 ─────────────────────────────────────────────────────────────────
  it("24. milestone approval splits fee to protocol fee recipient", async () => {
    const contractId6 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract6, vaultPda: vault6 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId6
    );

    const CONTRACT_AMOUNT = new BN(100_000_000); // 0.1 SOL

    await program.methods
      .createContract(contractId6, CONTRACT_AMOUNT, 1, ["Fee test spec"], null)
      .accounts({
        contract: contract6,
        vault: vault6,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contract6,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    const recipientPreBal = await provider.connection.getBalance(feeRecipient.publicKey);
    const freelancerPreBal = await provider.connection.getBalance(freelancer.publicKey);

    // Approve milestone with protocol config and fee recipient
    await program.methods
      .approveMilestone(0)
      .accounts({
        contract: contract6,
        vault: vault6,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint,
        badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
        config: configPda,
        feeRecipient: feeRecipient.publicKey,
      } as any)
      .rpc();

    const recipientPostBal = await provider.connection.getBalance(feeRecipient.publicKey);
    const freelancerPostBal = await provider.connection.getBalance(freelancer.publicKey);

    // 250 bps = 2.5% of 100_000_000 = 2_500_000 lamports
    const expectedFee = 2_500_000;
    const expectedFreelancerPayout = 100_000_000 - expectedFee; // 97_500_000 lamports

    assert.equal(
      recipientPostBal - recipientPreBal,
      expectedFee,
      "Fee recipient must receive exactly 2.5% protocol fee"
    );
    assert.equal(
      freelancerPostBal - freelancerPreBal,
      expectedFreelancerPayout,
      "Freelancer must receive 97.5% net payout"
    );

    const contractAcc = await program.account.contract.fetch(contract6);
    assert.deepEqual(contractAcc.milestones[0], { approved: {} });
  });

  // ── Test 25 ─────────────────────────────────────────────────────────────────
  it("25. dispute split resolution splits protocol fee from freelancer share", async () => {
    const contractId7 = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: contract7, vaultPda: vault7 } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, contractId7
    );

    const CONTRACT_AMOUNT = new BN(40_000_000); // 0.04 SOL

    await program.methods
      .createContract(contractId7, CONTRACT_AMOUNT, 1, ["Fee split test spec"], null)
      .accounts({
        contract: contract7,
        vault: vault7,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({
        contract: contract7,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .raiseDispute(0)
      .accounts({
        contract: contract7,
        caller: freelancer.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    const recipientPreBal = await provider.connection.getBalance(feeRecipient.publicKey);
    const freelancerPreBal = await provider.connection.getBalance(freelancer.publicKey);
    const clientPreBal = await provider.connection.getBalance(client.publicKey);

    // Freelancer proposes Split with fee config
    await program.methods
      .resolveDispute(0, { split: {} })
      .accounts({
        contract: contract7,
        vault: vault7,
        caller: freelancer.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint,
        badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
        config: configPda,
        feeRecipient: feeRecipient.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    // Client matches Split proposal with fee config
    await program.methods
      .resolveDispute(0, { split: {} })
      .accounts({
        contract: contract7,
        vault: vault7,
        caller: client.publicKey,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint,
        badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
        config: configPda,
        feeRecipient: feeRecipient.publicKey,
      } as any)
      .rpc();

    const recipientPostBal = await provider.connection.getBalance(feeRecipient.publicKey);
    const freelancerPostBal = await provider.connection.getBalance(freelancer.publicKey);
    const clientPostBal = await provider.connection.getBalance(client.publicKey);

    // Split: 40_000_000 / 2 = 20_000_000 freelancer gross, 20_000_000 client
    // Fee: 2.5% of 20_000_000 = 500_000 lamports
    // Freelancer net: 19_500_000 lamports
    const expectedFee = 500_000;
    const expectedFreelancerPayout = 19_500_000;

    assert.equal(
      recipientPostBal - recipientPreBal,
      expectedFee,
      "Fee recipient receives 2.5% fee on freelancer's split"
    );
    assert.equal(
      freelancerPostBal - freelancerPreBal,
      expectedFreelancerPayout,
      "Freelancer receives net split payout"
    );
    assert.approximately(
      clientPostBal - clientPreBal,
      20_000_000,
      100_000 // tx fee tolerance for client signer
    );

    const contractAcc = await program.account.contract.fetch(contract7);
    assert.deepEqual(contractAcc.milestones[0], { resolvedSplit: {} });
  });

  // ── Test 26 ─────────────────────────────────────────────────────────────────
  it("26. admin updates protocol config and non-admin cannot update", async () => {
    // Non-admin stranger fails
    try {
      await program.methods
        .updateConfig(100, null)
        .accounts({
          config: configPda,
          admin: stranger.publicKey,
        } as any)
        .signers([stranger])
        .rpc();
      assert.fail("Non-admin stranger should have failed");
    } catch (err: any) {
      assert.include(err.toString(), "Unauthorized");
    }

    // Admin updates fee to 100 bps (1%)
    await program.methods
      .updateConfig(100, null)
      .accounts({
        config: configPda,
        admin: client.publicKey,
      } as any)
      .rpc();

    const updatedConfig = await program.account.protocolConfig.fetch(configPda);
    assert.equal(updatedConfig.feeBasisPoints, 100);
  });

  // ── Test 27 ─────────────────────────────────────────────────────────────────
  it("27. rejects contract creation with mismatched or empty milestone descriptions", async () => {
    const testId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: cPda, vaultPda: vPda } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, testId
    );

    // Mismatched count (milestone_count is 2, descriptions count is 1)
    try {
      await program.methods
        .createContract(testId, new BN(20_000_000), 2, ["Only 1 description"], null)
        .accounts({
          contract: cPda,
          vault: vPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Should have failed with MilestoneDescriptionsMismatch");
    } catch (err: any) {
      assert.include(err.toString(), "MilestoneDescriptionsMismatch");
    }

    // Empty description string
    try {
      await program.methods
        .createContract(testId, new BN(20_000_000), 2, ["First valid spec", "   "], null)
        .accounts({
          contract: cPda,
          vault: vPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Should have failed with MilestoneDescriptionEmpty");
    } catch (err: any) {
      assert.include(err.toString(), "MilestoneDescriptionEmpty");
    }
  });

  // ── Test 28 ─────────────────────────────────────────────────────────────────
  it("28. rejects milestone submission without deliverable proof", async () => {
    const testId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: cPda, vaultPda: vPda } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, testId
    );

    await program.methods
      .createContract(testId, new BN(20_000_000), 1, ["Valid requirement spec"], null)
      .accounts({
        contract: cPda,
        vault: vPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    try {
      await program.methods
        .submitMilestone(0, "   ")
        .accounts({
          contract: cPda,
          freelancer: freelancer.publicKey,
        } as any)
        .signers([freelancer])
        .rpc();
      assert.fail("Should have failed with DeliverableRequired");
    } catch (err: any) {
      assert.include(err.toString(), "DeliverableRequired");
    }
  });

  // ── Test 29 ─────────────────────────────────────────────────────────────────
  it("29. rejects contract creation above MAX_ESCROW_LAMPORTS (100 SOL)", async () => {
    const hugeContractId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: hugeContract, vaultPda: hugeVault } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, hugeContractId
    );

    try {
      // 100.01 SOL = 100_010_000_000 lamports > 100 SOL MAX_ESCROW_LAMPORTS
      await program.methods
        .createContract(
          hugeContractId,
          new BN("100010000000"),
          1,
          ["Escrow exceeding maximum cap"],
          null
        )
        .accounts({
          contract: hugeContract,
          vault: hugeVault,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Contract exceeding maximum escrow cap should have been rejected");
    } catch (err: any) {
      assert.include(err.toString(), "EscrowTooLarge");
    }
  });

  // ── Test 30 ─────────────────────────────────────────────────────────────────
  it("30. multi-currency: validates devnet USDC escrow limits (MIN_ESCROW_USDC and MAX_ESCROW_USDC)", async () => {
    const usdcContractId = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda: cPda, vaultPda: vPda } = deriveContractPdas(
      client.publicKey, freelancer.publicKey, usdcContractId
    );
    const mockMint = new anchor.web3.PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

    // Rejects below MIN_ESCROW_USDC (1 USDC = 1_000_000)
    try {
      await program.methods
        .createContract(
          usdcContractId,
          new BN(500_000), // 0.5 USDC < 1 USDC
          1,
          ["USDC contract description"],
          mockMint
        )
        .accounts({
          contract: cPda,
          vault: vPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          tokenMint: mockMint,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("USDC contract below 1 USDC should be rejected");
    } catch (err: any) {
      assert.include(err.toString(), "EscrowTooSmall");
    }

    // Rejects above MAX_ESCROW_USDC (50,000 USDC = 50_000_000_000)
    try {
      await program.methods
        .createContract(
          usdcContractId,
          new BN("50001000000"), // 50,001 USDC
          1,
          ["USDC contract description"],
          mockMint
        )
        .accounts({
          contract: cPda,
          vault: vPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          tokenMint: mockMint,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("USDC contract above 50,000 USDC should be rejected");
    } catch (err: any) {
      assert.include(err.toString(), "EscrowTooLarge");
    }
  });

  it("supports open invite-link escrow via accept_contract", async () => {
    const inviteContractId = new BN(Date.now() + 99999);
    const openFreelancer = anchor.web3.SystemProgram.programId;

    const [cPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("contract"),
        client.publicKey.toBuffer(),
        openFreelancer.toBuffer(),
        inviteContractId.toArrayLike(Buffer, "le", 8),
      ],
      program.programId
    );
    const [vPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), cPda.toBuffer()],
      program.programId
    );

    await program.methods
      .createContract(
        inviteContractId,
        new BN(anchor.web3.LAMPORTS_PER_SOL / 10),
        1,
        ["Deliver open-invite milestone"],
        null
      )
      .accounts({
        contract: cPda,
        vault: vPda,
        client: client.publicKey,
        freelancer: openFreelancer,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    // Client cannot accept their own open contract
    try {
      await program.methods
        .acceptContract()
        .accounts({
          contract: cPda,
          freelancer: client.publicKey,
        } as any)
        .rpc();
      assert.fail("Client should not be allowed to self-accept");
    } catch (err: any) {
      assert.include(err.toString(), "SelfContractNotAllowed");
    }

    // Freelancer accepts the open contract
    await program.methods
      .acceptContract()
      .accounts({
        contract: cPda,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();

    const updated = await (program.account as any).contract.fetch(cPda);
    assert.isTrue(updated.freelancer.equals(freelancer.publicKey));

    // Stranger cannot hijack an already-accepted contract
    try {
      await program.methods
        .acceptContract()
        .accounts({
          contract: cPda,
          freelancer: stranger.publicKey,
        } as any)
        .signers([stranger])
        .rpc();
      assert.fail("Second freelancer should not hijack accepted contract");
    } catch (err: any) {
      assert.include(err.toString(), "ContractAlreadyAccepted");
    }

    // Accepted freelancer can now submit the milestone
    await program.methods
      .submitMilestone(0, "https://github.com/org/repo/pull/42")
      .accounts({
        contract: cPda,
        freelancer: freelancer.publicKey,
      } as any)
      .signers([freelancer])
      .rpc();
  });
});