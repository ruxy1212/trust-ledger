"use client";

import BN from "bn.js";
import { lamportsToSol, milestoneStatusName } from "@/lib/format";
import { MilestoneRow, type Role } from "./MilestoneRow";

export type { Role };

export type ContractView = {
  milestoneCount: number;
  milestones: unknown[]; // decoded MilestoneStatus enum objects
  milestoneDescriptions?: string[];
  submissions?: string[];
  rejectionReasons: string[];
  disputeResolutions?: (unknown | null)[];
  basePayout: BN;
  remainder: BN;
  tokenMint?: unknown;
};

export function MilestoneTracker({
  contract,
  contractAddress,
  role,
  pendingIndex,
  onSubmit,
  onApprove,
  onReject,
  onDispute,
  onResolve,
}: {
  contract: ContractView;
  contractAddress?: string;
  role: Role;
  pendingIndex: number | null;
  onSubmit: (index: number, deliverableUri: string) => void;
  onApprove: (index: number) => void;
  onReject: (index: number, reason: string) => void;
  onDispute: (index: number) => void;
  onResolve: (index: number, resolution: "releaseToFreelancer" | "refundToClient" | "split") => void;
}) {
  const isSettled = (s: string) =>
    s === "approved" || s === "resolvedRelease" || s === "resolvedRefund" || s === "resolvedSplit";

  const firstUnresolvedIndex = contract.milestones.findIndex(
    (status) => !isSettled(milestoneStatusName(status))
  );

  return (
    <ol className="flex flex-col gap-3">
      {contract.milestones.map((status, index) => {
        const payout =
          index === contract.milestoneCount - 1
            ? contract.basePayout.add(contract.remainder)
            : contract.basePayout;

        const rawProposal = contract.disputeResolutions?.[index];
        const disputeProposal = rawProposal ? Object.keys(rawProposal as object)[0] : null;

        return (
          <MilestoneRow
            key={index}
            index={index}
            contractAddress={contractAddress}
            status={milestoneStatusName(status)}
            description={contract.milestoneDescriptions?.[index]}
            submission={contract.submissions?.[index]}
            reason={contract.rejectionReasons[index]}
            disputeProposal={disputeProposal}
            payoutSol={lamportsToSol(payout)}
            role={role}
            isPending={pendingIndex === index}
            isCurrent={firstUnresolvedIndex === -1 || index === firstUnresolvedIndex}
            onSubmit={(deliverableUri) => onSubmit(index, deliverableUri)}
            onApprove={() => onApprove(index)}
            onReject={(reason) => onReject(index, reason)}
            onDispute={() => onDispute(index)}
            onResolve={(res) => onResolve(index, res)}
          />
        );
      })}
    </ol>
  );
}
