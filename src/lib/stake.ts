import { rhiveToBaseUnits } from "@/lib/rhive";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;
export const SOL_DECIMALS = 9;
export const SOL_MINT = "SOL";
export const TON_DECIMALS = 9;
export const TON_MINT = "TON";

export type StakeAsset = "rhive" | "sol" | "usdc" | "ton";
export type TelegramStakeAsset = "sol" | "usdc" | "ton";

export const SOL_PRESETS = [0.01, 0.02, 0.05, 0.1] as const;
export const TON_USD_PRESETS = [1, 2, 3, 5] as const;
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
    const asset = requested == null || requested === "" ? "ton" : parseStakeAsset(requested);
    if (asset !== "ton") return { error: "Ranked duels use TON." };
    return "ton";
  }
  if (requested != null && requested !== "" && requested !== "rhive") {
    return { error: "Ranked duels use $RHIVE." };
  }
  return "rhive";
}

export function parseStakeAsset(value: unknown): StakeAsset | null {
  return value === "rhive" || value === "sol" || value === "usdc" || value === "ton" ? value : null;
}

export function stakeDecimals(asset: StakeAsset): number {
  if (asset === "sol" || asset === "ton") return SOL_DECIMALS;
  if (asset === "usdc") return USDC_DECIMALS;
  return 6;
}

export function stakeMint(asset: StakeAsset): string {
  if (asset === "usdc") return USDC_MINT;
  if (asset === "sol") return SOL_MINT;
  if (asset === "ton") return TON_MINT;
  return "";
}

export function stakeSymbol(asset: StakeAsset): string {
  if (asset === "sol") return "SOL";
  if (asset === "usdc") return "USDC";
  if (asset === "ton") return "TON";
  return "$RHIVE";
}

export function telegramStakeBounds(asset: TelegramStakeAsset): { min: number; max: number | null; fallback: number } {
  if (asset === "usdc") return { min: 1, max: 10, fallback: 2 };
  if (asset === "ton") return { min: 1, max: null, fallback: 3 };
  return { min: 0.01, max: 0.1, fallback: 0.02 };
}

export function parseStakeAmount(asset: StakeAsset, value: unknown): number | null {
  const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const decimals = asset === "ton" ? 2 : stakeDecimals(asset);
  const scale = 10 ** decimals;
  const scaled = Math.round(amount * scale);
  if (Math.abs(amount * scale - scaled) > 1e-6) return null;
  return scaled / scale;
}

export function stakeAmountError(asset: StakeAsset, amount: number | null): string | null {
  if (asset === "rhive") return null;
  if (amount === null) return asset === "ton" ? "Enter a ranked entry in dollars." : `Enter a ranked entry in ${stakeSymbol(asset)}.`;
  const bounds = telegramStakeBounds(asset);
  if (amount < bounds.min) {
    return asset === "ton"
      ? `Ranked entry must be at least ${formatStake(bounds.min, asset)}.`
      : `Ranked entry must be between ${formatStake(bounds.min, asset)} and ${formatStake(bounds.max ?? bounds.min, asset)}.`;
  }
  if (bounds.max != null && amount > bounds.max) {
    return `Ranked entry must be between ${formatStake(bounds.min, asset)} and ${formatStake(bounds.max, asset)}.`;
  }
  return null;
}

export function stakeBaseUnits(asset: StakeAsset, amount: number): bigint {
  return rhiveToBaseUnits(amount, stakeDecimals(asset));
}

export function formatStake(amount: number, asset: StakeAsset): string {
  if (asset === "ton") {
    const rounded = Math.round(amount * 100) / 100;
    const dollars = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
    return `$${dollars} TON`;
  }
  const decimals = stakeDecimals(asset);
  const rounded = Math.round(amount * 10 ** decimals) / 10 ** decimals;
  return `${rounded.toLocaleString("en-US", { maximumFractionDigits: decimals })} ${stakeSymbol(asset)}`;
}

export function winnerStake(amount: number, asset: StakeAsset): { pot: number; commission: number; winner: number } {
  if (asset === "ton") {
    const pot = Math.round(amount * 200) / 100;
    const commission = Math.round(pot * 10) / 100;
    return { pot, commission, winner: Math.round((pot - commission) * 100) / 100 };
  }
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
