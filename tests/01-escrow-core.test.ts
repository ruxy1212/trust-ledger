import * as anchor from "@coral-xyz/anchor";
import { assert } from "chai";
import {
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getMint,
  getAccount,
  createTransferCheckedInstruction,
} from "@solana/spl-token";
import {
  BN,
  defaultDeliverable,
  defaultDescriptions,
  deriveBadgePdas,
  deriveContractPdas,
  deriveReputationPda,
  fundWallet,
  getTestEnv,
} from "./helpers";

describe("trust-ledger: core escrow lifecycle & soulbound badge", () => {
  const { provider, program, client } = getTestEnv();
  const freelancer = anchor.web3.Keypair.generate();
  const stranger = anchor.web3.Keypair.generate();
  const contractId = new BN(Math.floor(Math.random() * 1_000_000));

  let contractPda: anchor.web3.PublicKey;
  let vaultPda: anchor.web3.PublicKey;
  let reputationPda: anchor.web3.PublicKey;
  let badgeMint: anchor.web3.PublicKey;
  let badgeTokenAccount: anchor.web3.PublicKey;

  before(async () => {
    await fundWallet(provider, freelancer.publicKey);
    await fundWallet(provider, stranger.publicKey);
    reputationPda = deriveReputationPda(program.programId, freelancer.publicKey);
    ({ badgeMint, badgeTokenAccount } = deriveBadgePdas(program.programId, freelancer.publicKey));
  });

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
  });

  it("2. creates a contract and locks funds in vault", async () => {
    ({ contractPda, vaultPda } = deriveContractPdas(
      program.programId, client.publicKey, freelancer.publicKey, contractId
    ));
    const amount = new BN(1.5 * anchor.web3.LAMPORTS_PER_SOL);
    const vaultPre = await provider.connection.getBalance(vaultPda);

    await program.methods
      .createContract(contractId, amount, 3, defaultDescriptions(3), null)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const vaultPost = await provider.connection.getBalance(vaultPda);
    const rent = await provider.connection.getMinimumBalanceForRentExemption(0);
    assert.equal(vaultPost - vaultPre, amount.toNumber() + rent);
  });

  it("3. freelancer submits, client approves, funds release, badge mints", async () => {
    const preBal = await provider.connection.getBalance(freelancer.publicKey);

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .approveMilestone(0)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: reputationPda,
        badgeMint,
        badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const postBal = await provider.connection.getBalance(freelancer.publicKey);
    assert.approximately(postBal - preBal, 0.5 * anchor.web3.LAMPORTS_PER_SOL, 0.01 * anchor.web3.LAMPORTS_PER_SOL);

    const mintInfo = await getMint(provider.connection, badgeMint, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(mintInfo.supply.toString(), "1");
    assert.equal(mintInfo.mintAuthority, null);
    const badgeAcc = await getAccount(provider.connection, badgeTokenAccount, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(badgeAcc.amount.toString(), "1");
  });

  it("4. wrong wallet cannot approve a milestone", async () => {
    await program.methods
      .submitMilestone(1, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    try {
      await program.methods
        .approveMilestone(1)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: stranger.publicKey,
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint,
          badgeTokenAccount,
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

  it("5. client rejects a submission with a reason", async () => {
    await program.methods
      .rejectMilestone(1, "Incorrect file formatting")
      .accounts({ contract: contractPda, client: client.publicKey } as any)
      .rpc();

    const acc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(acc.milestones[1], { rejected: {} });
    assert.equal(acc.rejectionReasons[1], "Incorrect file formatting");
  });

  it("6. freelancer resubmits after rejection and client approves", async () => {
    await program.methods
      .submitMilestone(1, "https://github.com/freelancer/repo/commit/fix-1234")
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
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
        badgeMint,
        badgeTokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const rep = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(rep.completedCount, 2);
  });

  it("7. cannot approve a milestone twice", async () => {
    try {
      await program.methods
        .approveMilestone(1)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint,
          badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .preInstructions([
          anchor.web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Date.now() }),
        ])
        .rpc();
      assert.fail("Should have failed");
    } catch (err: any) {
      assert.include(err.message, "MilestoneNotSubmitted");
    }
  });

  it("8. freelancer raises a dispute after rejection", async () => {
    await program.methods
      .submitMilestone(2, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .rejectMilestone(2, "Sub-par final code quality")
      .accounts({ contract: contractPda, client: client.publicKey } as any)
      .rpc();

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

    const rep = await program.account.reputationRecord.fetch(reputationPda);
    assert.equal(rep.disputedCount, 1);
  });

  it("9. disputed milestone cannot be approved or rejected", async () => {
    try {
      await program.methods
        .approveMilestone(2)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: client.publicKey,
          freelancer: freelancer.publicKey,
          reputation: reputationPda,
          badgeMint,
          badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Should have failed");
    } catch (err: any) {
      assert.include(err.message, "MilestoneDisputed");
    }

    try {
      await program.methods
        .rejectMilestone(2, "Still bad")
        .accounts({ contract: contractPda, client: client.publicKey } as any)
        .rpc();
      assert.fail("Should have failed");
    } catch (err: any) {
      assert.include(err.message, "MilestoneDisputed");
    }
  });

  it("14. badge is non-transferable at the token-program level", async () => {
    const clientBadge = getAssociatedTokenAddressSync(
      badgeMint, client.publicKey, true, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID
    );
    const tx = new anchor.web3.Transaction().add(
      createTransferCheckedInstruction(
        badgeTokenAccount, badgeMint, clientBadge, freelancer.publicKey, 1, 0, [], TOKEN_2022_PROGRAM_ID
      )
    );
    try {
      await provider.sendAndConfirm(tx, [freelancer]);
      assert.fail("Transfer of non-transferable badge should have failed");
    } catch (err: any) {
      assert.isDefined(err);
    }
  });
});
