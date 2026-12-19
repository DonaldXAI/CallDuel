import { TOKEN_DECIMALS, TOKEN_MINT } from "@/lib/cherry";

export const RHIVE_PRESETS = [500, 1000, 2500, 5000] as const;

export function rhiveMint(): string {
  return process.env.RHIVE_MINT?.trim() || process.env.NEXT_PUBLIC_RHIVE_MINT?.trim() || TOKEN_MINT;
}

export function publicRhiveMint(): string {
  return process.env.NEXT_PUBLIC_RHIVE_MINT?.trim() || TOKEN_MINT;
}

function envAmount(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function rankedEntryDefault(): number {
  return envAmount("RANKED_ENTRY_RHIVE", 1000);
}

export function rankedEntryMin(): number {
  return envAmount("MIN_RANKED_ENTRY_RHIVE", 500);
}

export function rankedEntryMax(): number {
  return envAmount("MAX_RANKED_ENTRY_RHIVE", 5000);
}

export function rhiveToBaseUnits(amount: number, decimals = TOKEN_DECIMALS): bigint {
  const fixed = amount.toFixed(decimals);
  const [whole, fraction = ""] = fixed.split(".");
  return BigInt(whole) * BigInt(10) ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

export function baseUnitsToRhive(base: bigint, decimals = TOKEN_DECIMALS): number {
  const scale = 10 ** decimals;
  return Number(base) / scale;
}

export function formatRhive(amount: number): string {
  const rounded = Math.round(amount * 1_000_000) / 1_000_000;
  return `${rounded.toLocaleString("en-US", { maximumFractionDigits: 6 })} $RHIVE`;
}

export function parseEntryAmount(value: unknown): number | null {
  const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const scaled = Math.round(amount * 1_000_000);
  if (Math.abs(amount * 1_000_000 - scaled) > 1e-6) return null;
  return scaled / 1_000_000;
}

export function entryAmountError(amount: number | null): string | null {
  if (amount === null) return "Enter a ranked entry in $RHIVE.";
  const min = rankedEntryMin();
  const max = rankedEntryMax();
  if (amount < min || amount > max) {
    return `Ranked entry must be between ${formatRhive(min)} and ${formatRhive(max)}.`;
  }
  return null;
}
