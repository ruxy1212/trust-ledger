import { FreelancerOption } from "@/lib/fetch-profiles";
import { shortAddress } from "@/lib/format";
import { PublicKey } from "@solana/web3.js";
import { ReputationStat } from "@/components/ReputationStat";
import { MilestoneSpecEditor } from "@/components/MilestoneSpecEditor";
import { Dispatch, FormEvent, SetStateAction } from "react";

interface HireFormProps {
  handleSubmit: (e: FormEvent<HTMLFormElement>) => void;
  currency: "SOL" | "USDC";
  setCurrency: Dispatch<SetStateAction<"SOL" | "USDC">>;
  amountInput: string;
  setAmountInput: Dispatch<SetStateAction<string>>;
  mode: "invite" | "dropdown" | "paste";
  setMode: Dispatch<SetStateAction<"invite" | "dropdown" | "paste">>;
  options: FreelancerOption[];
  selectedWallet: string;
  setSelectedWallet: Dispatch<SetStateAction<string>>;
  pastedAddress: string;
  setPastedAddress: Dispatch<SetStateAction<string>>;
  freelancerAddress: string;
  freelancerPubkey: PublicKey | null;
  isSelf: boolean;
  minEscrow: number;
  maxEscrow: number;
  isAmountTooLow: boolean;
  isAmountTooHigh: boolean;
  amount: number;

  milestoneCount: number;
  setMilestoneCount: Dispatch<SetStateAction<number>>;
  milestoneDescriptions: string[];
  setMilestoneDescriptions: Dispatch<SetStateAction<string[]>>;

  isMilestonePayoutTooLow: boolean;
  minMilestonePayout: number;
  error: string | null;
  canSubmit: boolean;
}

export default function HireForm({
  handleSubmit,
  currency,
  setCurrency,
  amountInput,
  setAmountInput,
  mode,
  setMode,
  options,
  selectedWallet,
  setSelectedWallet,
  pastedAddress,
  setPastedAddress,
  freelancerAddress,
  freelancerPubkey,
  isSelf,
  minEscrow,
  maxEscrow,
  isAmountTooLow,
  isAmountTooHigh,
  amount,

  milestoneCount,
  setMilestoneCount,
  milestoneDescriptions,
  setMilestoneDescriptions,

  isMilestonePayoutTooLow,
  minMilestonePayout,
  error,
  canSubmit,
}: HireFormProps) {

  const handleMilestoneCountChange = (count: number) => {
    const validCount = Math.max(1, Math.min(10, count || 1));
    setMilestoneCount(validCount);
    setMilestoneDescriptions((prev: string[]) => {
      const next = [...prev];
      while (next.length < validCount) {
        next.push(`Milestone ${next.length + 1}: Deliverable spec`);
      }
      return next.slice(0, validCount);
    });
  };

  return (
    <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-6">
      {/* Currency Selector */}
      <div>
        <label className="text-sm text-alter-secondary mb-2 block font-medium">
          Select Currency
        </label>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setCurrency("SOL");
              setAmountInput("1");
            }}
            className={`flex items-center justify-center gap-2 rounded-md border p-3 text-sm font-medium transition cursor-pointer ${
              currency === "SOL"
                ? "border-primary bg-primary/10 text-primary font-semibold"
                : "border-border bg-elevated text-alter-secondary hover:text-alter-primary"
            }`}
          >
            <span>Native SOL</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCurrency("USDC");
              setAmountInput("50");
            }}
            className={`flex items-center justify-center gap-2 rounded-md border p-3 text-sm font-medium transition cursor-pointer ${
              currency === "USDC"
                ? "border-primary bg-primary/10 text-primary font-semibold"
                : "border-border bg-elevated text-alter-secondary hover:text-alter-primary"
            }`}
          >
            <span>Devnet USDC</span>
          </button>
        </div>
        {currency === "USDC" && (
          <p className="mt-2 text-xs text-alter-muted">
            Mint: <span className="font-mono text-alter-secondary">4zMMC9...ncDU</span> (6 decimals). Ensure you have Devnet USDC in your wallet.
          </p>
        )}
      </div>

      <div>
        <label className="text-sm text-alter-secondary mb-2 block font-medium">
          Freelancer
        </label>
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <button
            type="button"
            onClick={() => setMode("invite")}
            className={mode === "invite" ? "text-primary font-medium" : "text-alter-muted hover:text-alter-secondary"}
          >
            Shareable invite link
          </button>
          <button
            type="button"
            onClick={() => setMode("dropdown")}
            className={mode === "dropdown" ? "text-primary font-medium" : "text-alter-muted hover:text-alter-secondary"}
          >
            Known freelancer
          </button>
          <button
            type="button"
            onClick={() => setMode("paste")}
            className={mode === "paste" ? "text-primary font-medium" : "text-alter-muted hover:text-alter-secondary"}
          >
            Paste address
          </button>
        </div>

        {mode === "invite" ? (
          <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-3 text-sm text-alter-secondary">
            No wallet address needed upfront. After you lock funds in escrow, you&apos;ll get a single link to send to your freelancer so they can accept and start work.
          </div>
        ) : mode === "dropdown" ? (
          options.length === 0 ? (
            <p className="rounded-md border border-border bg-elevated px-3 py-3 text-sm text-alter-muted">
              No one has created a profile yet — paste an address instead.
            </p>
          ) : (
            <select
              value={selectedWallet}
              onChange={(e) => setSelectedWallet(e.target.value)}
              className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-alter-primary outline-none focus-visible:border-primary"
            >
              <option value="">Select a freelancer…</option>
              {options.map((o) => (
                <option key={o.wallet.toBase58()} value={o.wallet.toBase58()}>
                  {o.displayName} — {shortAddress(o.wallet)} — {o.completedCount} completed, {o.disputedCount} disputed
                </option>
              ))}
            </select>
          )
        ) : (
          <input
            value={pastedAddress}
            onChange={(e) => setPastedAddress(e.target.value)}
            placeholder="Freelancer's wallet address"
            className="w-full rounded-md border border-border bg-elevated px-3 py-2 font-mono text-sm text-alter-primary outline-none focus-visible:border-primary"
          />
        )}

        {mode === "dropdown" &&
          selectedWallet &&
          (() => {
            const chosen = options.find((o) => o.wallet.toBase58() === selectedWallet);
            return chosen ? (
              <div className="mt-2">
                <ReputationStat
                  completedCount={chosen.completedCount}
                  disputedCount={chosen.disputedCount}
                />
              </div>
            ) : null;
          })()}

        {freelancerAddress && !freelancerPubkey && (
          <p className="mt-2 text-sm text-error">Not a valid Solana address.</p>
        )}

        {isSelf && (
          <p className="mt-2 text-sm text-error">
            You cannot hire yourself. Please select or paste a different freelancer wallet.
          </p>
        )}
      </div>

      <label className="flex flex-col gap-2 text-sm text-alter-secondary">
        Total amount ({currency})
        <input
          type="number"
          step={currency === "SOL" ? "0.01" : "1"}
          min={minEscrow}
          max={maxEscrow}
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          className="rounded-md border border-border bg-elevated px-3 py-2 font-mono text-alter-primary outline-none focus-visible:border-primary"
        />
      </label>
      {isAmountTooLow && amount > 0 && (
        <p className="text-xs text-error">
          Minimum contract escrow is {minEscrow} {currency} (anti-farming floor).
        </p>
      )}
      {isAmountTooHigh && (
        <p className="text-xs text-error">
          Maximum contract escrow is {maxEscrow.toLocaleString()} {currency} (anti-fraud safety ceiling).
        </p>
      )}

      <MilestoneSpecEditor
        milestoneCount={milestoneCount}
        milestoneDescriptions={milestoneDescriptions}
        onCountChange={handleMilestoneCountChange}
        onDescriptionChange={(idx, val) =>
          setMilestoneDescriptions((prev) => {
            const updated = [...prev];
            updated[idx] = val;
            return updated;
          })
        }
      />
      {isMilestonePayoutTooLow && !isAmountTooLow && (
        <p className="text-xs text-error">
          Each milestone payout must be at least {minMilestonePayout} {currency}.
        </p>
      )}

      {amount > 0 && milestoneCount > 0 && (
        <p className="font-mono text-xs text-alter-muted">
          ≈ {(amount / milestoneCount).toFixed(currency === "SOL" ? 4 : 2)} {currency} per milestone
        </p>
      )}

      {error && <p className="text-sm text-error">{error}</p>}

      <button
        type="submit"
        disabled={!canSubmit}
        className="neon-glow rounded-md bg-primary px-4 py-3 text-sm font-medium text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
      >
        {status === "submitting" ? "Locking funds…" : `Sign & lock ${currency} in escrow`}
      </button>
    </form>
  );
}
