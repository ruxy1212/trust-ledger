import * as anchor from "@coral-xyz/anchor";
import { assert } from "chai";
import { TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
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

describe("trust-ledger: dispute resolution", () => {
  const { provider, program, client } = getTestEnv();
  const freelancer = anchor.web3.Keypair.generate();

  let reputationPda: anchor.web3.PublicKey;
  let badgeMint: anchor.web3.PublicKey;
  let badgeTokenAccount: anchor.web3.PublicKey;

  before(async () => {
    await fundWallet(provider, freelancer.publicKey);
    reputationPda = deriveReputationPda(program.programId, freelancer.publicKey);
    ({ badgeMint, badgeTokenAccount } = deriveBadgePdas(program.programId, freelancer.publicKey));
  });

  it("18. client unilaterally resolves dispute via ReleaseToFreelancer", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(anchor.web3.LAMPORTS_PER_SOL / 2), 1, ["Release test"], null)
      .accounts({
        contract: contractPda, vault: vaultPda, client: client.publicKey,
        freelancer: freelancer.publicKey, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .raiseDispute(0)
      .accounts({
        contract: contractPda, caller: freelancer.publicKey, client: client.publicKey,
        freelancer: freelancer.publicKey, reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    const preBal = await provider.connection.getBalance(freelancer.publicKey);
    await program.methods
      .resolveDispute(0, { releaseToFreelancer: {} })
      .accounts({
        contract: contractPda, vault: vaultPda, caller: client.publicKey,
        client: client.publicKey, freelancer: freelancer.publicKey, reputation: reputationPda,
        badgeMint, badgeTokenAccount, tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const acc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(acc.milestones[0], { resolvedRelease: {} });
    const postBal = await provider.connection.getBalance(freelancer.publicKey);
    assert.approximately(postBal - preBal, 0.5 * anchor.web3.LAMPORTS_PER_SOL, 0.01 * anchor.web3.LAMPORTS_PER_SOL);
  });

  it("19 & 20. client raises dispute, freelancer refunds & unlocks pipeline", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(40_000_000), 2, defaultDescriptions(2), null)
      .accounts({
        contract: contractPda, vault: vaultPda, client: client.publicKey,
        freelancer: freelancer.publicKey, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .raiseDispute(0)
      .accounts({
        contract: contractPda, caller: client.publicKey, client: client.publicKey,
        freelancer: freelancer.publicKey, reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const clientPre = await provider.connection.getBalance(client.publicKey);
    await program.methods
      .resolveDispute(0, { refundToClient: {} })
      .accounts({
        contract: contractPda, vault: vaultPda, caller: freelancer.publicKey,
        client: client.publicKey, freelancer: freelancer.publicKey, reputation: reputationPda,
        badgeMint, badgeTokenAccount, tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    const clientPost = await provider.connection.getBalance(client.publicKey);
    assert.approximately(clientPost - clientPre, 20_000_000, 10_000_000);

    await program.methods
      .submitMilestone(1, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();
    const acc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(acc.milestones[1], { submitted: {} });
  });

  it("21. mutual agreement via Split resolves dispute", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(20_000_000), 1, ["Split test spec"], null)
      .accounts({
        contract: contractPda, vault: vaultPda, client: client.publicKey,
        freelancer: freelancer.publicKey, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    await program.methods
      .submitMilestone(0, defaultDeliverable)
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .raiseDispute(0)
      .accounts({
        contract: contractPda, caller: freelancer.publicKey, client: client.publicKey,
        freelancer: freelancer.publicKey, reputation: reputationPda,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .resolveDispute(0, { split: {} })
      .accounts({
        contract: contractPda, vault: vaultPda, caller: freelancer.publicKey,
        client: client.publicKey, freelancer: freelancer.publicKey, reputation: reputationPda,
        badgeMint, badgeTokenAccount, tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .signers([freelancer])
      .rpc();

    await program.methods
      .resolveDispute(0, { split: {} })
      .accounts({
        contract: contractPda, vault: vaultPda, caller: client.publicKey,
        client: client.publicKey, freelancer: freelancer.publicKey, reputation: reputationPda,
        badgeMint, badgeTokenAccount, tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const acc = await program.account.contract.fetch(contractPda);
    assert.deepEqual(acc.milestones[0], { resolvedSplit: {} });
  });
});
