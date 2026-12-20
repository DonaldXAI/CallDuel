import { rhiveToBaseUnits } from "@/lib/rhive";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;
export const SOL_DECIMALS = 9;
export const SOL_MINT = "SOL";

export type StakeAsset = "rhive" | "sol" | "usdc";
export type TelegramStakeAsset = "sol" | "usdc";

export const SOL_PRESETS = [0.01, 0.02, 0.05, 0.1] as const;
export const USDC_PRESETS = [1, 2, 5, 10] as const;

export function isTelegramUser(userKey: string): boolean {
  return userKey.startsWith("tg:");
}

export function playPlatform(userKey: string): "telegram" | "guest" | "cherry" {
  if (userKey.startsWith("tg:")) return "telegram";
  if (userKey.startsWith("guest:")) return "guest";
  return "cherry";
}

export function samePlatform(left: string, right: string): boolean {
  return playPlatform(left) === playPlatform(right);
}

export function rankedAssetFor(userKey: string, requested: unknown): StakeAsset | { error: string } {
  if (isTelegramUser(userKey)) {
    const asset = requested == null || requested === "" ? "sol" : parseStakeAsset(requested);
    if (asset !== "sol") return { error: "Ranked duels use SOL." };
    return "sol";
  }
  if (requested != null && requested !== "" && requested !== "rhive") {
    return { error: "Ranked duels use $RHIVE." };
  }
  return "rhive";
}

export function parseStakeAsset(value: unknown): StakeAsset | null {
  return value === "rhive" || value === "sol" || value === "usdc" ? value : null;
}

export function stakeDecimals(asset: StakeAsset): number {
  if (asset === "sol") return SOL_DECIMALS;
  if (asset === "usdc") return USDC_DECIMALS;
  return 6;
}

export function stakeMint(asset: StakeAsset): string {
  if (asset === "usdc") return USDC_MINT;
  if (asset === "sol") return SOL_MINT;
  return "";
}

export function stakeSymbol(asset: StakeAsset): string {
  if (asset === "sol") return "SOL";
  if (asset === "usdc") return "USDC";
  return "$RHIVE";
}

export function telegramStakeBounds(asset: TelegramStakeAsset): { min: number; max: number; fallback: number } {
  if (asset === "usdc") return { min: 1, max: 10, fallback: 2 };
  return { min: 0.01, max: 0.1, fallback: 0.02 };
}

export function parseStakeAmount(asset: StakeAsset, value: unknown): number | null {
  const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const decimals = stakeDecimals(asset);
  const scale = 10 ** decimals;
  const scaled = Math.round(amount * scale);
  if (Math.abs(amount * scale - scaled) > 1e-6) return null;
  return scaled / scale;
}

export function stakeAmountError(asset: StakeAsset, amount: number | null): string | null {
  if (asset === "rhive") return null;
  if (amount === null) return `Enter a ranked entry in ${stakeSymbol(asset)}.`;
  const bounds = telegramStakeBounds(asset);
  if (amount < bounds.min || amount > bounds.max) {
    return `Ranked entry must be between ${formatStake(bounds.min, asset)} and ${formatStake(bounds.max, asset)}.`;
  }
  return null;
}

export function stakeBaseUnits(asset: StakeAsset, amount: number): bigint {
  return rhiveToBaseUnits(amount, stakeDecimals(asset));
}

export function formatStake(amount: number, asset: StakeAsset): string {
  const decimals = stakeDecimals(asset);
  const rounded = Math.round(amount * 10 ** decimals) / 10 ** decimals;
  return `${rounded.toLocaleString("en-US", { maximumFractionDigits: decimals })} ${stakeSymbol(asset)}`;
}

export function winnerStake(amount: number, asset: StakeAsset): { pot: number; commission: number; winner: number } {
  const entry = stakeBaseUnits(asset, amount);
  const pot = entry * BigInt(2);
  const commission = (pot * BigInt(1000)) / BigInt(10000);
  const scale = 10 ** stakeDecimals(asset);
  return {
    pot: Number(pot) / scale,
    commission: Number(commission) / scale,
    winner: Number(pot - commission) / scale,
  };
}
