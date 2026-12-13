import { AnchorProvider, Idl, Program, setProvider } from "@anchor-lang/core";
import { Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { assert } from "chai";
import BN from "bn.js";
import { IDL } from "../types/idl";
import {
  deriveProfilePda,
  deriveContractPda,
  deriveVaultPda,
  deriveReputationPda,
  deriveBadgeMintPda,
  deriveBadgeTokenAccount,
  generateContractId,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from "../lib/pda";
import { contracts, freelancerProfiles, reputationRecords } from "../types/accounts";
import { getAta, createIdempotentAtaInstruction } from "../lib/tokens";
import { Transaction } from "@solana/web3.js";

describe("trust-ledger frontend smoke suite", () => {
  const provider = AnchorProvider.env();
  setProvider(provider);

  // Cast IDL via unknown so @anchor-lang/core's strict literal Idl constraint matches JSON import
  const program = new Program(IDL as unknown as Idl, provider);
  const client = (provider.wallet as { payer: Keypair }).payer;
  const freelancer = Keypair.generate();

  async function fundWallet(pubkey: PublicKey, amountSol = 2) {
    const signature = await provider.connection.requestAirdrop(
      pubkey,
      amountSol * LAMPORTS_PER_SOL
    );
    const latestBlockhash = await provider.connection.getLatestBlockhash();
    await provider.connection.confirmTransaction({ signature, ...latestBlockhash });
  }

  before(async () => {
    await fundWallet(freelancer.publicKey);
  });

  it("derives PDAs and runs SOL open-invite → accept → submit → approve flow", async () => {
    const profilePda = deriveProfilePda(freelancer.publicKey);
    await program.methods
      .createProfile("Frontend Smoke Tester")
      .accounts({
        profile: profilePda,
        freelancer: freelancer.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .signers([freelancer])
      .rpc();

    const profile = await freelancerProfiles(program).fetchNullable(profilePda);
    assert.isNotNull(profile);
    assert.equal(profile!.displayName, "Frontend Smoke Tester");

    const contractId = generateContractId();
    const contractPda = deriveContractPda(client.publicKey, SystemProgram.programId, contractId);
    const vaultPda = deriveVaultPda(contractPda);

    await program.methods
      .createContract(contractId, new BN(LAMPORTS_PER_SOL / 2), 1, ["Deliver MVP"], null)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: SystemProgram.programId,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    await program.methods
      .acceptContract()
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey })
      .signers([freelancer])
      .rpc();

    await program.methods
      .submitMilestone(0, "https://example.com/preview")
      .accounts({ contract: contractPda, freelancer: freelancer.publicKey })
      .signers([freelancer])
      .rpc();

    await program.methods
      .approveMilestone(0)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        reputation: deriveReputationPda(freelancer.publicKey),
        badgeMint: deriveBadgeMintPda(freelancer.publicKey),
        badgeTokenAccount: deriveBadgeTokenAccount(freelancer.publicKey),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const contract = await contracts(program).fetch(contractPda);
    const rep = await reputationRecords(program).fetchNullable(deriveReputationPda(freelancer.publicKey));
    assert.isTrue(contract.freelancer.equals(freelancer.publicKey));
    assert.isNotNull(rep);
    assert.equal(rep!.completedCount, 1);
  });

  it("creates and settles a USDC SPL-token contract via frontend helpers", async () => {
    const mint = await createMint(provider.connection, client, client.publicKey, null, 6);
    const clientAta = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      client,
      mint,
      client.publicKey
    );
    await mintTo(provider.connection, client, mint, clientAta.address, client, 20_000_000);

    const contractId = generateContractId();
    const contractPda = deriveContractPda(client.publicKey, freelancer.publicKey, contractId);
    const vaultPda = deriveVaultPda(contractPda);
    const vaultAta = getAta(mint, vaultPda, true);

    const tx = new Transaction().add(
      createIdempotentAtaInstruction(client.publicKey, vaultAta, vaultPda, mint)
    );
    const ix = await program.methods
      .createContract(contractId, new BN(10_000_000), 1, ["USDC milestone"], mint)
      .accounts({
        contract: contractPda,
        vault: vaultPda,
        client: client.publicKey,
        freelancer: freelancer.publicKey,
        tokenMint: mint,
        clientTokenAccount: clientAta.address,
        vaultTokenAccount: vaultAta,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    tx.add(ix);
    await provider.sendAndConfirm(tx);

    const vaultAcc = await getAccount(provider.connection, vaultAta);
    assert.equal(Number(vaultAcc.amount), 10_000_000);
  });
});
