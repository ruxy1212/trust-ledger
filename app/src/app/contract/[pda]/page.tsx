"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useProgram, useReadOnlyProgram } from "@/lib/anchor-client";
import {
  deriveVaultPda,
  deriveReputationPda,
  deriveBadgeMintPda,
  deriveBadgeTokenAccount,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from "@/lib/pda";
import { lamportsToSol, shortAddress, isMilestoneSettled } from "@/lib/format";
import { MilestoneTracker, Role, ContractView } from "@/components/MilestoneTracker";
import { contracts } from "@/types/accounts";
import BN from "bn.js";
import Link from "next/link";
import { MilestoneProgress } from "@/components/MilestoneProgress";

export default function ContractPage({
  params,
}: {
  params: Promise<{ pda: string }>;
}) {
  const { pda } = use(params);
  const { publicKey } = useWallet();
  const program = useProgram();
  const readOnlyProgram = useReadOnlyProgram();

  const [contract, setContract] = useState<
    (ContractView & { client: PublicKey; freelancer: PublicKey; amount: BN; tokenMint: PublicKey | null }) | null
  >(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingIndex, setPendingIndex] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const contractPda = useMemo(() => {
    try {
      return new PublicKey(pda);
    } catch {
      return null;
    }
  }, [pda]);

  const reload = useCallback(async () => {
    if (!contractPda) return;
    try {
      const data = await contracts(readOnlyProgram).fetch(contractPda);
      // Cast is TS-only: the IDL type is inferred from a JSON import rather
      // than anchor-codegen'd, so field types don't always line up exactly
      // with the hand-written ContractView shape below. Runtime decoding
      // (what actually matters) comes straight from the on-chain IDL either way.
      setContract(data as unknown as ContractView & { client: PublicKey; freelancer: PublicKey; amount: BN; tokenMint: PublicKey | null });
      setLoadError(null);
    } catch {
      setLoadError("No contract found at that address.");
    }
  }, [readOnlyProgram, contractPda]);

  useEffect(() => {
    if (!contractPda) return;
    let cancelled = false;

    (async () => {
      try {
        const data = await contracts(readOnlyProgram).fetch(contractPda);
        if (cancelled) return;
        setContract(data as unknown as ContractView & { client: PublicKey; freelancer: PublicKey; amount: BN; tokenMint: PublicKey | null });
        setLoadError(null);
      } catch {
        if (!cancelled) setLoadError("No contract found at that address.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [readOnlyProgram, contractPda]);

  if (!contractPda || loadError) {
    return (
      <div className="mx-auto max-w-md text-center py-20">
        <h2 className="font-display text-xl font-bold text-alter-primary">
          {!contractPda ? "Invalid Contract Address" : "Contract Not Found"}
        </h2>
        <p className="mt-2 text-sm text-alter-secondary">
          {!contractPda
            ? "The provided address is not a valid Solana public key."
            : loadError}
        </p>
        <div className="mt-6 flex justify-center gap-4">
          <Link
            href="/dashboard"
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover"
          >
            Go to Dashboard
          </Link>
          <Link
            href="/hire"
            className="glass-card rounded-md px-4 py-2 text-sm font-medium text-alter-primary"
          >
            Create Contract
          </Link>
        </div>
      </div>
    );
  }
  if (!contract) {
    return <p className="text-alter-muted text-center mt-50">Loading contract…</p>;
  }

  const isUnassigned = contract.freelancer.equals(SystemProgram.programId);

  const role: Role = !publicKey
    ? "viewer"
    : publicKey.equals(contract.client)
    ? "client"
    : !isUnassigned && publicKey.equals(contract.freelancer)
    ? "freelancer"
    : "viewer";

  async function handleAcceptContract() {
    if (!program || !publicKey || !contractPda) return;
    setAccepting(true);
    setActionError(null);
    try {
      await program.methods
        .acceptContract()
        .accounts({ contract: contractPda, freelancer: publicKey })
        .rpc();
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to accept contract.");
    } finally {
      setAccepting(false);
    }
  }

  function handleCopyInviteLink() {
    if (typeof window === "undefined") return;
    navigator.clipboard.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  const completed = contract.milestones.filter(isMilestoneSettled).length;

  async function runAction(index: number, action: () => Promise<void>) {
    setPendingIndex(index);
    setActionError(null);
    try {
      await action();
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Transaction failed.");
    } finally {
      setPendingIndex(null);
    }
  }

  async function handleSubmit(index: number, deliverableUri: string) {
    if (!program || !publicKey || !contractPda) return;
    await runAction(index, () =>
      program.methods
        .submitMilestone(index, deliverableUri)
        .accounts({ contract: contractPda, freelancer: publicKey })
        .rpc()
        .then(() => {})
    );
  }

  async function handleApprove(index: number) {
    if (!program || !publicKey || !contractPda || !contract) return;
    const vaultPda = deriveVaultPda(contractPda);
    const reputationPda = deriveReputationPda(contract.freelancer);
    const badgeMintPda = deriveBadgeMintPda(contract.freelancer);
    const badgeTokenAccount = deriveBadgeTokenAccount(contract.freelancer);
    await runAction(index, () =>
      program.methods
        .approveMilestone(index)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          client: publicKey,
          freelancer: contract.freelancer,
          reputation: reputationPda,
          badgeMint: badgeMintPda,
          badgeTokenAccount: badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc()
        .then(() => {})
    );
  }

  async function handleReject(index: number, reason: string) {
    if (!program || !publicKey || !contractPda) return;
    await runAction(index, () =>
      program.methods
        .rejectMilestone(index, reason)
        .accounts({ contract: contractPda, client: publicKey })
        .rpc()
        .then(() => {})
    );
  }

  async function handleDispute(index: number) {
    if (!program || !publicKey || !contractPda || !contract) return;
    const reputationPda = deriveReputationPda(contract.freelancer);
    await runAction(index, () =>
      program.methods
        .raiseDispute(index)
        .accounts({
          contract: contractPda,
          caller: publicKey,
          client: contract.client,
          freelancer: contract.freelancer,
          reputation: reputationPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc()
        .then(() => {})
    );
  }

  async function handleResolve(
    index: number,
    resolution: "releaseToFreelancer" | "refundToClient" | "split"
  ) {
    if (!program || !publicKey || !contractPda || !contract) return;
    const vaultPda = deriveVaultPda(contractPda);
    const reputationPda = deriveReputationPda(contract.freelancer);
    const badgeMintPda = deriveBadgeMintPda(contract.freelancer);
    const badgeTokenAccount = deriveBadgeTokenAccount(contract.freelancer);

    type DisputeResolutionArg =
      | { releaseToFreelancer: Record<string, never> }
      | { refundToClient: Record<string, never> }
      | { split: Record<string, never> };

    const resolutionArg = { [resolution]: {} } as DisputeResolutionArg;

    await runAction(index, () =>
      program.methods
        .resolveDispute(index, resolutionArg)
        .accounts({
          contract: contractPda,
          vault: vaultPda,
          caller: publicKey,
          client: contract.client,
          freelancer: contract.freelancer,
          reputation: reputationPda,
          badgeMint: badgeMintPda,
          badgeTokenAccount: badgeTokenAccount,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc()
        .then(() => {})
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-alter-primary">
            Contract
          </h1>
          <p className="font-mono text-xs text-alter-muted">
            {shortAddress(contractPda, 6)}
          </p>
          <p className="mt-1 text-sm text-alter-secondary">
            Client: {shortAddress(contract.client)}{publicKey && publicKey.equals(contract.client) && " (You)"} → Freelancer:{" "}
            {isUnassigned ? (
              <span className="text-primary font-medium">Open invite (awaiting acceptance)</span>
            ) : (
              <>
                {shortAddress(contract.freelancer)}
                {publicKey && publicKey.equals(contract.freelancer) && " (You)"}
              </>
            )}{" "}
            ·{" "}
            {contract.tokenMint
              ? `${(contract.amount.toNumber() / 1_000_000).toFixed(2)} Devnet USDC`
              : `${lamportsToSol(contract.amount).toFixed(4)} SOL`} total
          </p>
        </div>
        {!publicKey && <WalletMultiButton />}
      </div>

      <MilestoneProgress totalMilestones={contract.milestoneCount} completed={completed} className="mb-8" />

      {isUnassigned && role === "client" && (
        <div className="mb-6 flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-alter-primary">Escrow funded — ready to share</p>
            <p className="text-xs text-alter-secondary">
              Send this link to your freelancer so they can review the milestones and accept.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyInviteLink}
            className="shrink-0 rounded-md bg-primary px-4 py-2 text-xs font-medium text-white transition hover:bg-primary-hover"
          >
            {copiedLink ? "Copied link!" : "Copy invite link"}
          </button>
        </div>
      )}

      {isUnassigned && role !== "client" && (
        <div className="mb-6 flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-alter-primary">You&apos;ve been invited to this contract</p>
            <p className="text-xs text-alter-secondary">
              Review the milestone scope and escrow amount below, then accept to bind your wallet as the freelancer.
            </p>
          </div>
          {publicKey ? (
            <button
              type="button"
              disabled={accepting || !program}
              onClick={handleAcceptContract}
              className="neon-glow shrink-0 rounded-md bg-primary px-4 py-2 text-xs font-medium text-white transition hover:bg-primary-hover disabled:opacity-40"
            >
              {accepting ? "Accepting…" : "Accept & Start Work"}
            </button>
          ) : (
            <WalletMultiButton />
          )}
        </div>
      )}

      {!isUnassigned && role === "viewer" && publicKey && (
        <p className="mb-6 rounded-md border border-border bg-elevated px-4 py-3 text-sm text-alter-secondary">
          {"You're viewing this contract, but the connected wallet is neither the client nor the freelancer — nothing here is actionable for you."}
        </p>
      )}

      {actionError && <p className="mb-4 text-sm text-error">{actionError}</p>}

      <MilestoneTracker
        contract={contract}
        contractAddress={contractPda.toBase58()}
        role={role}
        pendingIndex={pendingIndex}
        onSubmit={handleSubmit}
        onApprove={handleApprove}
        onReject={handleReject}
        onDispute={handleDispute}
        onResolve={handleResolve}
      />
      <div className="flex flex-wrap items-center justify-center py-8 gap-4">
        <Link
          href="/dashboard"
          className="neon-glow rounded-md bg-primary px-6 py-3 text-sm font-medium text-white transition hover:bg-primary-hover"
        >
          Back to Dashboard
        </Link>
      </div>
    </div>
  );
}
