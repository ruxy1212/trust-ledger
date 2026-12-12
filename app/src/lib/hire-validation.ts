export function getEscrowBounds(currency: "SOL" | "USDC") {
  return currency === "SOL"
    ? { minEscrow: 0.01, maxEscrow: 100, minMilestonePayout: 0.002 }
    : { minEscrow: 1, maxEscrow: 50_000, minMilestonePayout: 0.2 };
}

export function validateHireForm({
  amount,
  currency,
  milestoneCount,
  milestoneDescriptions,
}: {
  amount: number;
  currency: "SOL" | "USDC";
  milestoneCount: number;
  milestoneDescriptions: string[];
}) {
  const { minEscrow, maxEscrow, minMilestonePayout } = getEscrowBounds(currency);
  const isAmountTooLow = amount < minEscrow;
  const isAmountTooHigh = amount > maxEscrow;
  const isMilestonePayoutTooLow =
    milestoneCount > 0 && amount / milestoneCount < minMilestonePayout;
  const hasValidDescriptions =
    milestoneDescriptions.length === milestoneCount &&
    milestoneDescriptions.every((d) => d.trim().length > 0 && d.trim().length <= 100);

  return {
    minEscrow,
    maxEscrow,
    minMilestonePayout,
    isAmountTooLow,
    isAmountTooHigh,
    isMilestonePayoutTooLow,
    hasValidDescriptions,
  };
}
