import * as anchor from "@coral-xyz/anchor";
import { assert } from "chai";
import { BN, deriveContractPdas, fundWallet, getTestEnv } from "./helpers";

describe("trust-ledger: open invite-link escrow", () => {
  const { provider, program, client } = getTestEnv();
  const freelancer = anchor.web3.Keypair.generate();
  const stranger = anchor.web3.Keypair.generate();

  before(async () => {
    await fundWallet(provider, freelancer.publicKey);
    await fundWallet(provider, stranger.publicKey);
  });

  it("supports open invite-link escrow via accept_contract", async () => {
    const inviteContractId = new BN(Date.now() + 99999);
    const openFreelancer = anchor.web3.SystemProgram.programId;
    const { contractPda, vaultPda } = deriveContractPdas(
      program.programId, client.publicKey, openFreelancer, inviteContractId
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
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: openFreelancer,
        systemProgram: anchor.web3.SystemProgram.programId,
      } as any)
      .rpc();

    try {
      await program.methods
        .acceptContract()
        .accounts({ contract: contractPda, freelancer: client.publicKey } as any)
        .rpc();
      assert.fail("Client should not be allowed to self-accept");
    } catch (err: any) {
      assert.include(err.toString(), "SelfContractNotAllowed");
    }

    await program.methods
      .acceptContract()
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();

    const updated = await (program.account as any).contract.fetch(contractPda);
    assert.isTrue(updated.freelancer.equals(freelancer.publicKey));

    try {
      await program.methods
        .acceptContract()
        .accounts({ contract: contractPda, freelancer: stranger.publicKey } as any)
        .signers([stranger])
        .rpc();
      assert.fail("Second freelancer should not hijack accepted contract");
    } catch (err: any) {
      assert.include(err.toString(), "ContractAlreadyAccepted");
    }

    await program.methods
      .submitMilestone(0, "https://github.com/org/repo/pull/42")
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey } as any)
      .signers([freelancer])
      .rpc();
  });
});
