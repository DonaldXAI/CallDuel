export const MIN_RANKED_FEE_LAMPORTS = 10_000;

export function rankedFundingMessage(input: {
  lamports: number;
  tokenAmount: string;
  baseUnits: string;
  entryLabel: string;
}): string | null {
  const needsSol = input.lamports < MIN_RANKED_FEE_LAMPORTS;
  const needsRhive = BigInt(input.tokenAmount) < BigInt(input.baseUnits);
  if (needsSol && needsRhive) {
    return `Fund this wallet with SOL and $RHIVE. The ranked entry is ${input.entryLabel}, and the payment needs a small amount of SOL for the network fee.`;
  }
  if (needsSol) return "Fund this wallet with SOL for the network fee.";
  if (needsRhive) return `Fund this wallet with $RHIVE. The ranked entry is ${input.entryLabel}.`;
  return null;
}
