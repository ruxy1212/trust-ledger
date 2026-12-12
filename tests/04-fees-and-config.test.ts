import * as anchor from "@coral-xyz/anchor";
import { assert } from "chai";
import { TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  BN,
  defaultDeliverable,
  deriveBadgePdas,
  deriveConfigPda,
  deriveContractPdas,
  deriveReputationPda,
  fundWallet,
  getTestEnv,
} from "./helpers";

describe("trust-ledger: protocol config & fee splits", () => {
  const { provider, program, client } = getTestEnv();
  const freelancer = anchor.web3.Keypair.generate();
  const stranger = anchor.web3.Keypair.generate();
  const feeRecipient = anchor.web3.Keypair.generate();

  let configPda: anchor.web3.PublicKey;
  let reputationPda: anchor.web3.PublicKey;
  let badgeMint: anchor.web3.PublicKey;
  let badgeTokenAccount: anchor.web3.PublicKey;

  before(async () => {
    await fundWallet(provider, freelancer.publicKey);
    await fundWallet(provider, stranger.publicKey);
    await fundWallet(provider, feeRecipient.publicKey, 1);
    configPda = deriveConfigPda(program.programId);
    reputationPda = deriveReputationPda(program.programId, freelancer.publicKey);
    ({ badgeMint, badgeTokenAccount } = deriveBadgePdas(program.programId, freelancer.publicKey));
  });

  it("22 & 23. initializes protocol config (250 bps) and rejects >1000 bps", async () => {
    await program.methods
      .initializeConfig(250)
      .accounts({
        config: configPda,
        admin: client.publicKey,
        feeRecipient: feeRecipient.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    const cfg = await program.account.protocolConfig.fetch(configPda);
    assert.equal(cfg.feeBasisPoints, 250);

    try {
      await program.methods
        .updateConfig(1500, null)
        .accounts({ config: configPda, admin: client.publicKey } as any)
        .rpc();
      assert.fail("Expected FeeTooHigh");
    } catch (err: any) {
      assert.include(err.toString(), "FeeTooHigh");
    }
  });

  it("24. milestone approval splits 2.5% fee to protocol recipient", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(100_000_000), 1, ["Fee test spec"], null)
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

    const recipPre = await provider.connection.getBalance(feeRecipient.publicKey);
    const freePre = await provider.connection.getBalance(freelancer.publicKey);

    await program.methods
      .approveMilestone(0)
      .accounts({
        contract: contractPda, vault: vaultPda, client: client.publicKey,
        freelancer: freelancer.publicKey, reputation: reputationPda,
        badgeMint, badgeTokenAccount, tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: anchor.web3.SystemProgram.programId,
        config: configPda, feeRecipient: feeRecipient.publicKey,
      } as any)
      .rpc();

    assert.equal((await provider.connection.getBalance(feeRecipient.publicKey)) - recipPre, 2_500_000);
    assert.equal((await provider.connection.getBalance(freelancer.publicKey)) - freePre, 97_500_000);
  });

  it("25. dispute split resolution takes fee from freelancer share", async () => {
    const id = new BN(Math.floor(Math.random() * 1_000_000));
    const { contractPda, vaultPda } = deriveContractPdas(program.programId, client.publicKey, freelancer.publicKey, id);

    await program.methods
      .createContract(id, new BN(40_000_000), 1, ["Fee split test spec"], null)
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

    const recipPre = await provider.connection.getBalance(feeRecipient.publicKey);
    const freePre = await provider.connection.getBalance(freelancer.publicKey);

    for (const [caller, signers] of [
      [freelancer.publicKey, [freelancer]],
      [client.publicKey, []],
    ] as const) {
      await program.methods
        .resolveDispute(0, { split: {} })
        .accounts({
          contract: contractPda, vault: vaultPda, caller, client: client.publicKey,
          freelancer: freelancer.publicKey, reputation: reputationPda,
          badgeMint, badgeTokenAccount, tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: anchor.web3.SystemProgram.programId,
          config: configPda, feeRecipient: feeRecipient.publicKey,
        } as any)
        .signers([...signers])
        .rpc();
    }

    assert.equal((await provider.connection.getBalance(feeRecipient.publicKey)) - recipPre, 500_000);
    assert.equal((await provider.connection.getBalance(freelancer.publicKey)) - freePre, 19_500_000);
  });

  it("26. admin updates protocol config and non-admin cannot", async () => {
    try {
      await program.methods
        .updateConfig(100, null)
        .accounts({ config: configPda, admin: stranger.publicKey } as any)
        .signers([stranger])
        .rpc();
      assert.fail("Expected Unauthorized");
    } catch (err: any) {
      assert.include(err.toString(), "Unauthorized");
    }

    await program.methods
      .updateConfig(100, null)
      .accounts({ config: configPda, admin: client.publicKey } as any)
      .rpc();
    const cfg = await program.account.protocolConfig.fetch(configPda);
    assert.equal(cfg.feeBasisPoints, 100);
  });
});
