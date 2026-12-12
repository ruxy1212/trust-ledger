"use client";

import { use, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useReadOnlyProgram } from "@/lib/anchor-client";
import { deriveProfilePda, deriveReputationPda, deriveBadgeMintPda } from "@/lib/pda";
import { shortAddress } from "@/lib/format";
import { ReputationStat } from "@/components/ReputationStat";
import { freelancerProfiles, reputationRecords } from "@/types/accounts";
import Link from "next/link";
import { useRouter } from '@bprogress/next/app'
import BN from "bn.js";

export default function ProfilePage({
  params,
}: {
  params: Promise<{ wallet: string }>;
}) {
  const { wallet } = use(params);
  const router = useRouter();
  const program = useReadOnlyProgram();
  const { connection } = useConnection();
  const { publicKey } = useWallet();

  const [displayName, setDisplayName] = useState<string | null>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [disputedCount, setDisputedCount] = useState(0);
  const [earnedVolume, setEarnedVolume] = useState<BN | undefined>(undefined);
  const [reputationScore, setReputationScore] = useState<BN | undefined>(undefined);
  const [hasBadge, setHasBadge] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [copiedProfileLink, setCopiedProfileLink] = useState(false);

  let walletPubkey: PublicKey | null = null;
  try {
    walletPubkey = new PublicKey(wallet);
  } catch {
    walletPubkey = null;
  }

  useEffect(() => {
    if (!walletPubkey) {
      setNotFound(true);
      return;
    }
    const w = walletPubkey;

    (async () => {
      const [profile, reputation, badgeMintInfo] = await Promise.all([
        freelancerProfiles(program).fetchNullable(deriveProfilePda(w)),
        reputationRecords(program).fetchNullable(deriveReputationPda(w)),
        connection.getAccountInfo(deriveBadgeMintPda(w)),
      ]);

      setDisplayName(profile?.displayName ?? null);
      setCompletedCount(reputation?.completedCount ?? 0);
      setDisputedCount(reputation?.disputedCount ?? 0);
      setEarnedVolume(reputation?.earnedVolume);
      setReputationScore(reputation?.reputationScore);
      // The badge mint is created once, on the freelancer's first-ever
      // approved milestone — its mere existence on chain IS "has a badge."
      setHasBadge(badgeMintInfo !== null);
    })();
  }, [program, connection, walletPubkey]);

  if (!walletPubkey || notFound) {
    return (
      <div className="mx-auto max-w-md text-center py-20">
        <h2 className="font-display text-xl font-bold text-alter-primary">Invalid Wallet Address</h2>
        <p className="mt-2 text-sm text-alter-secondary">
          The requested address is not a valid Solana public key.
        </p>
        <div className="mt-6 flex justify-center gap-4">
          <Link
            href="/dashboard"
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover"
          >
            Dashboard
          </Link>
          <Link
            href="/profile/create"
            className="glass-card rounded-md px-4 py-2 text-sm font-medium text-alter-primary"
          >
            Create Profile
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg text-center">

      <h1 className="font-display text-2xl font-bold text-alter-primary">
        {displayName ?? "Unregistered freelancer"}
        {hasBadge && (
          <span className="ml-2 align-middle text-sm text-success" title="Completed at least one milestone — badge is non-transferable">
            ✓ Verified builder
          </span>
        )}
      </h1>
      <p className="font-mono text-xs text-alter-muted">{shortAddress(walletPubkey, 6)}</p>

      <div className="mt-4">
        <ReputationStat
          completedCount={completedCount}
          disputedCount={disputedCount}
          earnedVolume={earnedVolume}
          reputationScore={reputationScore}
          className="text-base"
        />
      </div>

      {!displayName && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-alter-secondary">
            This wallet has not claimed a display name yet, but the reputation metrics above are
            read directly from on-chain data.
          </p>
          {publicKey && publicKey.equals(walletPubkey) && (
            <Link
              href="/profile/create"
              className="inline-block rounded-md border border-primary/40 bg-primary/10 px-4 py-2 text-xs font-medium text-primary transition hover:bg-primary/20"
            >
              Claim a display name (optional)
            </Link>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center py-8 gap-4">
        <button
          type="button"
          onClick={() => {
            if (typeof window === "undefined") return;
            navigator.clipboard.writeText(window.location.href);
            setCopiedProfileLink(true);
            setTimeout(() => setCopiedProfileLink(false), 2000);
          }}
          className="glass-card rounded-md px-6 py-3 text-sm font-medium text-alter-primary cursor-pointer"
        >
          {copiedProfileLink ? "Copied profile link!" : "Copy profile link"}
        </button>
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
