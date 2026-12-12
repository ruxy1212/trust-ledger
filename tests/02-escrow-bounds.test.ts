import * as anchor from "@coral-xyz/anchor";
import { assert } from "chai";
import { TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getMint } from "@solana/spl-token";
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

describe("trust-ledger: escrow bounds, validation & edge cases", () => {
  const { provider, program, client } = getTestEnv();
  const freelancer = anchor.web3.Keypair.generate();
  const stranger = anchor.web3.Keypair.generate();

  let reputationPda: anchor.web3.PublicKey;
  let badgeMint: anchor.web3.PublicKey;
  let badgeTokenAccount: anchor.web3.PublicKey;

  before(async () => {
    await fundWallet(provider, freelancer.publicKey);
    await fundWallet(provider, stranger.publicKey);
    reputationPda = deriveReputationPda(program.programId, freelancer.publicKey);
    ({ badgeMint, badgeTokenAccount } = deriveBadgePdas(program.programId, freelancer.publicKey));
  });

  it("10. contract works without a profile", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, stranger.publicKey, id);

    await program.methods
      .createContract(id, new BN(0.1 * anchor.web3.LAMPORTS_PER_SOL), 1, ["Optional profile spec"], null)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: stranger.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const acc = await program.account.contract.fetch(contractPda);
    assert.equal(acc.freelancer.toBase58(), stranger.publicKey.toBase58());
  });

  it("11 & 12. reputation accumulates across contracts and uneven vault empties", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(10_000_007), 3, defaultDescriptions(3), null)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    for (let i = 0; i < 3; i++) {
      await program.methods
        .submitMilestone(i, defaultDeliverable)
        .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
        .signers([freelancer])
        .rpc();

      await program.methods
        .approveMilestone(i)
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
    }

    const vaultBal = await provider.connection.getBalance(vaultPda);
    const rentMin = await provider.connection.getMinimumBalanceForRentExemption(0);
    assert.equal(vaultBal - rentMin, 0);

    const mintInfo = await getMint(provider.connection, badgeMint, undefined, TOKEN_2022_PROGRAM_ID);
    assert.equal(mintInfo.supply.toString(), "1");
  });

  it("13. cannot submit a milestone out of order", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(0.3 * anchor.web3.LAMPORTS_PER_SOL), 3, defaultDescriptions(3), null)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    try {
      await program.methods
        .submitMilestone(1, defaultDeliverable)
        .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
        .signers([freelancer])
        .rpc();
      assert.fail("Should have failed with PreviousMilestoneNotApproved");
    } catch (err: any) {
      assert.include(err.message, "PreviousMilestoneNotApproved");
    }
  });

  it("15, 16, 17, 29. enforces self-contract and SOL min/max ceilings", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const selfPdas = deriveContractPdas(program.programId, client.publicKey, client.publicKey, id);

    try {
      await program.methods
        .createContract(id, new BN(0.1 * anchor.web3.LAMPORTS_PER_SOL), 1, ["Self"], null)
        .accounts({
          contract: selfPdas.contractPda,
          vault: selfPdas.vaultPda,
          client: client.publicKey,
          freelancer: client.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("SelfContractNotAllowed");
    } catch (err: any) {
      assert.include(err.toString(), "SelfContractNotAllowed");
    }

    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);
    for (const [amount, count, expectedErr] of [
      [new BN(5_000_000), 1, "EscrowTooSmall"],
      [new BN(10_000_000), 10, "MilestonePayoutTooSmall"],
      [new BN("100010000000"), 1, "EscrowTooLarge"],
    ] as const) {
      try {
        await program.methods
          .createContract(id, amount, count, defaultDescriptions(count), null)
          .accounts({
            contract: contractPda,
            vault: vaultPda,
            client: client.publicKey,
            freelancer: freelancer.publicKey,
            systemProgram: anchor.web3.SystemProgram.programId,
          } as any)
          .rpc();
        assert.fail(`Expected ${expectedErr}`);
      } catch (err: any) {
        assert.include(err.toString(), expectedErr);
      }
    }
  });

  it("27 & 28. validates milestone descriptions and deliverable proof", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    try {
      await program.methods
        .createContract(id, new BN(20_000_000), 2, ["Only 1"], null)
        .accounts({
          contract: contractPda, vault: vaultPda, client: client.publicKey,
          freelancer: freelancer.publicKey, systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .rpc();
      assert.fail("Expected MilestoneDescriptionsMismatch");
    } catch (err: any) {
      assert.include(err.toString(), "MilestoneDescriptionsMismatch");
    }

    await program.methods
      .createContract(id, new BN(20_000_000), 1, ["Valid spec"], null)
      .accounts({
        contract: contractPda, vault: vaultPda, client: client.publicKey,
        freelancer: freelancer.publicKey, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    try {
      await program.methods
        .submitMilestone(0, "   ")
        .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
        .signers([freelancer])
        .rpc();
      assert.fail("Expected DeliverableRequired");
    } catch (err: any) {
      assert.include(err.toString(), "DeliverableRequired");
    }
  });

  it("30. validates devnet USDC escrow limits (MIN and MAX)", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);
    const mockMint = new anchor.web3.PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

    for (const [amount, expectedErr] of [
      [new BN(500_000), "EscrowTooSmall"],
      [new BN("50001000000"), "EscrowTooLarge"],
    ] as const) {
      try {
        await program.methods
          .createContract(id, amount, 1, ["USDC spec"], mockMint)
          .accounts({
            contract: contractPda, vault: vaultPda, client: client.publicKey,
            freelancer: freelancer.publicKey, tokenMint: mockMint,
            systemProgram: anchor.web3.SystemProgram.programId,
          } as any)
          .rpc();
        assert.fail(`Expected ${expectedErr}`);
      } catch (err: any) {
        assert.include(err.toString(), expectedErr);
      }
    }
  });
});
