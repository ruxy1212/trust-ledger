"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { STATUS_LABEL } from "@/lib/format";
import { ArbiterCard } from "./ArbiterCard";
import { StatusPill, ActionButton } from "./MilestoneUiParts";

export type Role = "client" | "freelancer" | "viewer";

export function MilestoneRow({
  index,
  contractAddress,
  status,
  description,
  submission,
  reason,
  disputeProposal,
  payoutSol,
  role,
  isPending,
  isCurrent,
  onSubmit,
  onApprove,
  onReject,
  onDispute,
  onResolve,
}: {
  index: number;
  contractAddress?: string;
  status: string;
  description?: string;
  submission?: string;
  reason: string;
  disputeProposal?: string | null;
  payoutSol: number;
  role: Role;
  isPending: boolean;
  isCurrent: boolean;
  onSubmit: (deliverableUri: string) => void;
  onApprove: () => void;
  onReject: (reason: string) => void;
  onDispute: () => void;
  onResolve: (resolution: "releaseToFreelancer" | "refundToClient" | "split") => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reasonDraft, setReasonDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deliverableDraft, setDeliverableDraft] = useState("");

  const isDisputed = status === "disputed";
  const isSettled =
    status === "approved" ||
    status === "resolvedRelease" ||
    status === "resolvedRefund" ||
    status === "resolvedSplit";

  return (
    <motion.li
      className="glass-card relative rounded-lg p-5"
      style={{
        filter: isDisputed ? "saturate(0.55)" : undefined,
      }}
      animate={isPending ? { opacity: [1, 0.6, 1] } : { opacity: 1 }}
      transition={isPending ? { repeat: Infinity, duration: 1.1 } : undefined}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-alter-muted">
              {String(index + 1).padStart(2, "0")}
            </span>
            <StatusPill status={status} />
            {isDisputed && (
              <span className="text-xs text-warning" title="In dispute — can be resolved below">
                ⚖️ disputed
              </span>
            )}
            {!isCurrent && !isSettled && !isDisputed && (
              <span className="text-xs text-alter-muted" title="Locked until the previous milestone is settled">
                🔒 waiting on #{index}
              </span>
            )}
          </div>
          {description && (
            <p className="mt-1 text-sm font-medium text-alter-primary">
              {description}
            </p>
          )}
          <p className="mt-0.5 text-xs text-alter-muted">
            {STATUS_LABEL[status as keyof typeof STATUS_LABEL] ?? status}
          </p>
        </div>

        <div className="text-right font-mono text-sm text-alter-primary">
          {payoutSol.toFixed(4)} SOL
          {(status === "approved" || status === "resolvedRelease") && (
            <motion.div
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 300, damping: 18 }}
              className="text-success"
            >
              ✓ paid out
            </motion.div>
          )}
          {status === "resolvedRefund" && (
            <div className="text-warning text-xs mt-1">↩ refunded to client</div>
          )}
          {status === "resolvedSplit" && (
            <div className="text-accent text-xs mt-1">½ split 50/50</div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {submission && (
          <motion.div
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            className="mt-3 rounded-sm border border-border bg-elevated px-3 py-2 text-xs text-alter-secondary"
          >
            <span className="text-alter-muted">Deliverable proof: </span>
            {submission.startsWith("http") ? (
              <a
                href={submission}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-accent hover:underline break-all"
              >
                {submission}
              </a>
            ) : (
              <span className="font-mono text-alter-primary break-all">{submission}</span>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reason && (status === "rejected" || status === "disputed") && (
          <motion.p
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            className="mt-3 rounded-sm border border-border bg-elevated px-3 py-2 text-sm text-alter-secondary"
          >
            <span className="text-alter-muted">Reason: </span>
            {reason}
          </motion.p>
        )}
      </AnimatePresence>

      {isDisputed && (
        <>
          {contractAddress && (
            <ArbiterCard
              contractAddress={contractAddress}
              milestoneIndex={index}
              role={role}
              isPending={isPending}
              onAcceptRecommendation={(res) => onResolve(res)}
            />
          )}

          <div className="mt-4 rounded-md border border-border bg-elevated p-3">
            <p className="text-xs font-medium text-alter-primary mb-2">Dispute Resolution:</p>
            {disputeProposal && (
              <p className="text-xs text-info mb-3">
                Proposal on record: <span className="font-mono">{disputeProposal}</span>. When the other party confirms, funds release automatically.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {role === "client" && (
                <>
                  <ActionButton onClick={() => onResolve("releaseToFreelancer")} disabled={isPending} primary>
                    Release to Freelancer
                  </ActionButton>
                  <ActionButton onClick={() => onResolve("split")} disabled={isPending}>
                    {disputeProposal === "split" ? "Accept 50/50 Split" : "Propose 50/50 Split"}
                  </ActionButton>
                </>
              )}
              {role === "freelancer" && (
                <>
                  <ActionButton onClick={() => onResolve("refundToClient")} disabled={isPending} primary>
                    Refund to Client
                  </ActionButton>
                  <ActionButton onClick={() => onResolve("split")} disabled={isPending}>
                    {disputeProposal === "split" ? "Accept 50/50 Split" : "Propose 50/50 Split"}
                  </ActionButton>
                </>
              )}
            </div>
          </div>
        </>
      )}

      {role === "freelancer" && isCurrent && (status === "notSubmitted" || status === "rejected") && (
        <div className="mt-4">
          {!submitting ? (
            <div className="flex gap-2">
              <ActionButton onClick={() => setSubmitting(true)} disabled={isPending} primary>
                {status === "rejected" ? "Resubmit deliverable" : "Submit milestone"}
              </ActionButton>
              {status === "rejected" && (
                <ActionButton onClick={onDispute} disabled={isPending}>
                  Raise dispute
                </ActionButton>
              )}
            </div>
          ) : (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              className="flex flex-col gap-2"
            >
              <input
                type="text"
                value={deliverableDraft}
                onChange={(e) => setDeliverableDraft(e.target.value)}
                maxLength={200}
                placeholder="Live preview URL, Loom, Figma, doc, or GitHub PR/commit link"
                className="w-full rounded-sm border border-border bg-elevated p-2 text-sm text-alter-primary outline-none focus-visible:border-primary"
              />
              <div className="flex gap-2">
                <ActionButton
                  onClick={() => {
                    onSubmit(deliverableDraft);
                    setSubmitting(false);
                    setDeliverableDraft("");
                  }}
                  disabled={isPending || deliverableDraft.trim().length === 0}
                  primary
                >
                  Confirm delivery
                </ActionButton>
                <ActionButton onClick={() => setSubmitting(false)} disabled={isPending}>
                  Cancel
                </ActionButton>
              </div>
            </motion.div>
          )}
        </div>
      )}

      {role === "client" && isCurrent && status === "submitted" && (
        <div className="mt-4">
          {!rejecting ? (
            <div className="flex flex-wrap gap-2">
              <ActionButton onClick={onApprove} disabled={isPending} primary>
                Approve &amp; release {payoutSol.toFixed(4)} SOL
              </ActionButton>
              <ActionButton onClick={() => setRejecting(true)} disabled={isPending}>
                Reject
              </ActionButton>
              <ActionButton onClick={onDispute} disabled={isPending}>
                Raise dispute
              </ActionButton>
            </div>
          ) : (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              className="flex flex-col gap-2"
            >
              <textarea
                value={reasonDraft}
                onChange={(e) => setReasonDraft(e.target.value)}
                maxLength={200}
                placeholder="Which milestone requirement wasn't met? (visible to freelancer, max 200 chars)"
                className="w-full rounded-sm border border-border bg-elevated p-2 text-sm text-alter-primary outline-none focus-visible:border-primary"
                rows={2}
              />
              <div className="flex gap-2">
                <ActionButton
                  onClick={() => {
                    onReject(reasonDraft);
                    setRejecting(false);
                    setReasonDraft("");
                  }}
                  disabled={isPending || reasonDraft.trim().length === 0}
                  primary
                >
                  Send rejection
                </ActionButton>
                <ActionButton onClick={() => setRejecting(false)} disabled={isPending}>
                  Cancel
                </ActionButton>
              </div>
            </motion.div>
          )}
        </div>
      )}
    </motion.li>
  );
}
