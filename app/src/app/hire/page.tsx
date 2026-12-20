"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { useWallet, useConnection } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { useProgram, useReadOnlyProgram } from "@/lib/anchor-client";
import {
  deriveContractPda,
  deriveVaultPda,
  generateContractId,
} from "@/lib/pda";
import { solToLamportsBN } from "@/lib/format";
import { fetchFreelancerOptions, FreelancerOption } from "@/lib/fetch-profiles";
import {
  DEVNET_USDC_MINT,
  getAta,
  createIdempotentAtaInstruction,
  usdcToUnits,
} from "@/lib/tokens";
import { validateHireForm } from "@/lib/hire-validation";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes";
import BN from "bn.js";
import HireForm from "@/components/HireForm";

const DEFAULT_MILESTONE_DESCRIPTIONS = [
  "Milestone 1: Project kickoff & architecture",
  "Milestone 2: Core feature implementation",
  "Milestone 3: Final delivery & QA",
];

export default function HirePage() {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const program = useProgram();
  const readOnlyProgram = useReadOnlyProgram();
  const router = useRouter();

  const [options, setOptions] = useState<FreelancerOption[]>([]);
  const [mode, setMode] = useState<"invite" | "dropdown" | "paste">("invite");
  const [selectedWallet, setSelectedWallet] = useState("");
  const [pastedAddress, setPastedAddress] = useState("");
  const [currency, setCurrency] = useState<"SOL" | "USDC">("SOL");
  const [amountInput, setAmountInput] = useState<string>("1");
  const [milestoneCount, setMilestoneCount] = useState<number>(3);
  const [milestoneDescriptions, setMilestoneDescriptions] = useState<string[]>(
    DEFAULT_MILESTONE_DESCRIPTIONS
  );
  const [status, setStatus] = useState<"idle" | "submitting" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const isDirty =
    !submitted &&
    status !== "submitting" &&
    (mode !== "invite" ||
      selectedWallet !== "" ||
      pastedAddress !== "" ||
      currency !== "SOL" ||
      amountInput !== "1" ||
      milestoneCount !== 3 ||
      milestoneDescriptions.some((d, i) => d !== DEFAULT_MILESTONE_DESCRIPTIONS[i]));

  useUnsavedChangesGuard(isDirty);

  useEffect(() => {
    fetchFreelancerOptions(readOnlyProgram)
      .then(setOptions)
      .catch(() => setOptions([]));
  }, [readOnlyProgram]);

  const freelancerAddress =
    mode === "invite"
      ? SystemProgram.programId.toBase58()
      : mode === "dropdown"
      ? selectedWallet
      : pastedAddress.trim();

  let freelancerPubkey: PublicKey | null = null;
  try {
    if (freelancerAddress) freelancerPubkey = new PublicKey(freelancerAddress);
  } catch {
    freelancerPubkey = null;
  }

  const amount = Number(amountInput);
  const isSelf =
    mode !== "invite" && !!publicKey && !!freelancerPubkey && publicKey.equals(freelancerPubkey);

  const {
    minEscrow,
    maxEscrow,
    minMilestonePayout,
    isAmountTooLow,
    isAmountTooHigh,
    isMilestonePayoutTooLow,
    hasValidDescriptions,
  } = validateHireForm({
    amount,
    currency,
    milestoneCount,
    milestoneDescriptions,
  });

  const canSubmit =
    status !== "submitting" &&
    !!program &&
    !!publicKey &&
    !!freelancerPubkey &&
    !isSelf &&
    !isAmountTooLow &&
    !isAmountTooHigh &&
    !isMilestonePayoutTooLow &&
    hasValidDescriptions &&
    milestoneCount >= 1 &&
    milestoneCount <= 10;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!program || !publicKey || !freelancerPubkey) return;

    setStatus("submitting");
    setError(null);
    try {
      const contractId = generateContractId();
      const contractPda = deriveContractPda(publicKey, freelancerPubkey, contractId);
      const vaultPda = deriveVaultPda(contractPda);

      if (currency === "SOL") {
        await program.methods
          .createContract(
            contractId,
            solToLamportsBN(amount),
            milestoneCount,
            milestoneDescriptions,
            null
          )
          .accounts({
            contract: contractPda,
            vault: vaultPda,
            client: publicKey,
            freelancer: freelancerPubkey,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
      } else {
        // USDC Multi-currency flow
        const mint = DEVNET_USDC_MINT;
        const clientAta = getAta(mint, publicKey, false);
        const vaultAta = getAta(mint, vaultPda, true);

        // Pre-create vault ATA if it doesn't exist
        const tx = new Transaction().add(
          createIdempotentAtaInstruction(publicKey, vaultAta, vaultPda, mint)
        );

        const createContractIx = await program.methods
          .createContract(
            contractId,
            new BN(usdcToUnits(amount)),
            milestoneCount,
            milestoneDescriptions,
            mint
          )
          .accounts({
            contract: contractPda,
            vault: vaultPda,
            client: publicKey,
            freelancer: freelancerPubkey,
            tokenMint: mint,
            clientTokenAccount: clientAta,
            vaultTokenAccount: vaultAta,
            tokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .instruction();

        tx.add(createContractIx);
        await sendTransaction(tx, connection);
      }

      setSubmitted(true);
      router.push(`/contract/${contractPda.toBase58()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setStatus("error");
    }
  }

  if (!publicKey) {
    return (
      <div className="mx-auto max-w-md text-center p-4 md:p-6">
        <p className="mb-6 text-alter-secondary">
          Connect a wallet to create a contract.
        </p>
        <WalletMultiButton />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="font-display text-2xl font-bold text-alter-primary">
        Create a contract
      </h1>
      <p className="mt-2 text-sm text-alter-secondary">
        Your funds move into an escrow vault the moment you sign. Nothing pays
        out until you approve a milestone.
      </p>

      <HireForm
        handleSubmit={handleSubmit}
        currency={currency}
        setCurrency={setCurrency}
        amountInput={amountInput}
        setAmountInput={setAmountInput}
        mode={mode}
        setMode={setMode}
        options={options}
        selectedWallet={selectedWallet}
        setSelectedWallet={setSelectedWallet}
        pastedAddress={pastedAddress}
        setPastedAddress={setPastedAddress}
        freelancerAddress={freelancerAddress}
        freelancerPubkey={freelancerPubkey}
        isSelf={isSelf}
        minEscrow={minEscrow}
        maxEscrow={maxEscrow}
        isAmountTooLow={isAmountTooLow}
        isAmountTooHigh={isAmountTooHigh}
        amount={amount}

        milestoneCount={milestoneCount}
        setMilestoneCount={setMilestoneCount}
        milestoneDescriptions={milestoneDescriptions}
        setMilestoneDescriptions={setMilestoneDescriptions}

        isMilestonePayoutTooLow={isMilestonePayoutTooLow}
        minMilestonePayout={minMilestonePayout}
        error={error}
        canSubmit={canSubmit}
      />
    </div>
  );
}
