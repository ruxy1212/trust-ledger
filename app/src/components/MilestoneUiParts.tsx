"use client";

import { motion } from "motion/react";
import { STATUS_LABEL } from "@/lib/format";

export function StatusPill({ status }: { status: string }) {
  const color: Record<string, string> = {
    notSubmitted: "var(--alter-muted)",
    submitted: "var(--accent)",
    approved: "var(--success)",
    rejected: "var(--warning)",
    disputed: "var(--error)",
    resolvedRelease: "var(--success)",
    resolvedRefund: "var(--warning)",
    resolvedSplit: "var(--accent)",
  };
  return (
    <motion.span
      className="rounded-full px-2 py-0.5 text-xs font-medium"
      style={{
        color: color[status] ?? "var(--alter-muted)",
        background: `color-mix(in srgb, ${color[status] ?? "var(--alter-muted)"}, transparent 85%)`,
        border: `1px solid ${color[status] ?? "var(--alter-muted)"}`,
      }}
    >
      {status === "submitted" && (
        <span className="animate-pulse-dot mr-1 inline-block">●</span>
      )}
      {STATUS_LABEL[status as keyof typeof STATUS_LABEL] ?? status}
    </motion.span>
  );
}

export function ActionButton({
  children,
  onClick,
  disabled,
  primary,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      whileHover={disabled ? undefined : { y: -1 }}
      onClick={onClick}
      disabled={disabled}
      className="rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40"
      style={
        primary
          ? { background: "var(--primary)", color: "white" }
          : {
              background: "transparent",
              color: "var(--alter-primary)",
              border: "1px solid var(--border-bright)",
            }
      }
    >
      {children}
    </motion.button>
  );
}
