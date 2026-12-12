"use client";

import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";

export function HomeCtas() {
  const { publicKey } = useWallet();
  const reputationHref = publicKey
    ? `/profile/${publicKey.toBase58()}`
    : "/profile/create";

  return (
    <div className="flex flex-wrap items-center justify-center gap-4">
      <Link
        href="/hire"
        className="neon-glow rounded-md bg-primary px-6 py-3 text-sm font-medium text-white transition hover:bg-primary-hover"
      >
        Create Escrow Link
      </Link>
      <Link
        href={reputationHref}
        className="glass-card rounded-md px-6 py-3 text-sm font-medium text-alter-primary"
      >
        My Reputation
      </Link>
    </div>
  );
}
