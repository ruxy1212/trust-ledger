import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import {
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import idlJson from "../idls/trust_ledger.json";

export type TrustLedger = typeof idlJson;
export const { BN } = anchor.default;

export const defaultDeliverable = "https://github.com/freelancer/repo/commit/a1b2c3d4";

export function defaultDescriptions(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `Milestone ${i + 1} requirement spec`);
}

export function getTestEnv() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.TrustLedger as Program<TrustLedger>;
  const client = (provider.wallet as anchor.Wallet).payer;
  return { provider, program, client };
}

export async function fundWallet(
  provider: anchor.AnchorProvider,
  pubkey: anchor.web3.PublicKey,
  amountSol: number = 2
) {
  const signature = await provider.connection.requestAirdrop(
    pubkey,
    amountSol * anchor.web3.LAMPORTS_PER_SOL
  );
  const latestBlockhash = await provider.connection.getLatestBlockhash();
  await provider.connection.confirmTransaction({ signature, ...latestBlockhash });
}

export function deriveContractPdas(
  programId: anchor.web3.PublicKey,
  clientPk: anchor.web3.PublicKey,
  freelancerPk: anchor.web3.PublicKey,
  contractId: InstanceType<typeof BN>
) {
  const [contractPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [
      Buffer.from("contract"),
      clientPk.toBuffer(),
      freelancerPk.toBuffer(),
      contractId.toArrayLike(Buffer, "le", 8),
    ],
    programId
  );
  const [vaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), contractPda.toBuffer()],
    programId
  );
  return { contractPda, vaultPda };
}

export function deriveReputationPda(
  programId: anchor.web3.PublicKey,
  freelancerPk: anchor.web3.PublicKey
) {
  const [reputationPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("reputation"), freelancerPk.toBuffer()],
    programId
  );
  return reputationPda;
}

export function deriveBadgePdas(
  programId: anchor.web3.PublicKey,
  freelancerPk: anchor.web3.PublicKey
) {
  const [badgeMint] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("badge"), freelancerPk.toBuffer()],
    programId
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

export function deriveConfigPda(programId: anchor.web3.PublicKey) {
  const [configPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    programId
  );
  return configPda;
}
