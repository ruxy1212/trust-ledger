"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useReadOnlyProgram } from "@/lib/anchor-client";
import { fetchContractsAsClient, fetchContractsAsFreelancer } from "@/lib/fetch-contracts";
import { lamportsToSol, shortAddress, isMilestoneSettled } from "@/lib/format";
import type { ContractAccount } from "@/types/accounts";

type ContractEntry = { publicKey: PublicKey; account: ContractAccount };

export default function DashboardPage() {
  const { publicKey } = useWallet();
  const program = useReadOnlyProgram();

  const [asClient, setAsClient] = useState<ContractEntry[]>([]);
  const [asFreelancer, setAsFreelancer] = useState<ContractEntry[]>([]);
  const [loadedWallet, setLoadedWallet] = useState<string | null>(null);

  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;
    const walletKey = publicKey.toBase58();

    Promise.all([
      fetchContractsAsClient(program, publicKey),
      fetchContractsAsFreelancer(program, publicKey),
    ])
      .then(([c, f]) => {
        if (cancelled) return;
        setAsClient(c);
        setAsFreelancer(f);
      })
      .finally(() => {
        if (!cancelled) setLoadedWallet(walletKey);
      });

    return () => {
      cancelled = true;
    };
  }, [program, publicKey]);

  const loading = !!publicKey && loadedWallet !== publicKey.toBase58();

  if (!publicKey) {
    return (
      <div className="mx-auto max-w-md text-center">
        <p className="mb-6 text-alter-secondary">Connect a wallet to see your contracts.</p>
        <WalletMultiButton />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-2xl font-bold text-alter-primary">My contracts</h1>

      {loading ? <p className="text-alter-muted text-center mt-50">Loading…</p> : (
        <>
          <section className="mt-8">
            <h2 className="mb-3 text-sm font-medium text-alter-secondary">Hiring ({asClient.length})</h2>
            <ContractList items={asClient} />
          </section>

          <section className="mt-8">
            <h2 className="mb-3 text-sm font-medium text-alter-secondary">Working on ({asFreelancer.length})</h2>
            <ContractList items={asFreelancer} />
          </section>
        </>
      )}
    </div>
  );
}

function ContractList({ items }: { items: ContractEntry[] }) {
  if (items.length === 0) {
    return <p className="text-sm text-alter-muted">Nothing here yet.</p>;
  }

  return (
    <ul className="flex flex-col gap-3">
      {items.map(({ publicKey, account }) => {
        const completed = account.milestones.filter(isMilestoneSettled).length;
        const isUnassigned =
          account.freelancer && new PublicKey(account.freelancer).equals(SystemProgram.programId);
        const amountLabel = account.tokenMint
          ? `${(account.amount.toNumber() / 1_000_000).toFixed(2)} USDC`
          : `${lamportsToSol(account.amount).toFixed(4)} SOL`;

        return (
          <li key={publicKey.toBase58()}>
            <Link
              href={`/contract/${publicKey.toBase58()}`}
              className="glass-card flex items-center justify-between rounded-lg px-4 py-3"
            >
              <span className="flex items-center gap-2 font-mono text-xs text-alter-muted">
                {shortAddress(publicKey, 6)}
                {isUnassigned && (
                  <span className="rounded bg-primary/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-primary">
                    Open invite
                  </span>
                )}
              </span>
              <span className="text-sm text-alter-secondary">
                {completed}/{account.milestoneCount} milestones · {amountLabel}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
