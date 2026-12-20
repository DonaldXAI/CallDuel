import { entryAmountError, formatRhive, parseEntryAmount, rankedEntryDefault, rhiveMint, rhiveToBaseUnits } from "@/lib/rhive";
import { assertDailyWithinLimit, assertEntryWithinLimit, ensureTreasuryReady, rhiveDecimals, verifyEntryPayment } from "@/lib/solana-server";
import { sql } from "@/lib/db";
import { duelStakeAsset, rankedEntry, type DuelRow } from "@/lib/duels";
import {
  formatStake,
  isTelegramUser,
  parseStakeAmount,
  rankedAssetFor,
  stakeAmountError,
  stakeBaseUnits,
  stakeDecimals,
  stakeMint,
  type StakeAsset,
} from "@/lib/stake";
import {
  stakeUsdValue,
  telegramAsset,
  verifyTelegramEntryPayment,
} from "@/lib/stake-server";
import { telegramSpendsToday } from "@/lib/spends";
import { MAX_DAILY_OUTFLOW_USD } from "@/lib/cherry";
import { ensureTonTreasury, tonUsdPrice } from "@/lib/ton-server";

export type RankedQuote = {
  asset: StakeAsset;
  amount: number;
  mint: string;
  decimals: number;
  baseUnits: string;
  label: string;
};

export async function quoteRankedEntry(input: {
  userKey: string;
  wallet: string | null;
  requestedAsset: unknown;
  requestedAmount: unknown;
}): Promise<RankedQuote | { error: string; status: number }> {
  const asset = rankedAssetFor(input.userKey, input.requestedAsset);
  if (typeof asset !== "string") return { error: asset.error, status: 403 };

  if (asset === "rhive") {
    if (!input.wallet) return { error: "Ranked duels need a connected wallet.", status: 403 };
    const amount = parseEntryAmount(input.requestedAmount ?? rankedEntryDefault()) ?? 0;
    const amountError = entryAmountError(amount || null);
    if (amountError) return { error: amountError, status: 400 };
    const limitError = await assertEntryWithinLimit(amount);
    if (limitError) return { error: limitError, status: 409 };
    const treasuryError = await ensureTreasuryReady();
    if (treasuryError) return { error: treasuryError, status: 409 };
    const decimals = await rhiveDecimals();
    const spent = await sql<{ total: string }>(
      `select coalesce(sum(rhive_base_units), 0)::text as total from spends
        where wallet = $1 and coalesce(stake_asset, 'rhive') = 'rhive'
          and created_at >= date_trunc('day', now() at time zone 'utc')`,
      [input.wallet],
    );
    const nextSpend = Number(spent[0]?.total ?? 0) / 10 ** decimals + amount;
    const dailyError = await assertDailyWithinLimit(nextSpend);
    if (dailyError) return { error: dailyError, status: 409 };
    return {
      asset,
      amount,
      mint: rhiveMint(),
      decimals,
      baseUnits: rhiveToBaseUnits(amount, decimals).toString(),
      label: `Enter ranked duel: pay ${formatRhive(amount)}`,
    };
  }

  const telegram = telegramAsset(asset);
  if (!telegram || telegram === "sol" || telegram === "usdc") return { error: "Ranked duels use TON.", status: 400 };
  const amount = parseStakeAmount("ton", input.requestedAmount ?? null);
  const amountError = stakeAmountError("ton", amount);
  if (amountError || amount === null) return { error: amountError ?? "Enter a ranked entry.", status: 400 };
  if (amount > 1000) return { error: "Ranked entry must be at most $1,000.", status: 409 };
  const price = await tonUsdPrice();
  if (price === null) return { error: "TON price is unavailable. Try a ranked duel again shortly.", status: 409 };
  const treasuryError = await ensureTonTreasury();
  if (treasuryError) return { error: treasuryError, status: 409 };

  return {
    asset: "ton",
    amount,
    mint: stakeMint("ton"),
    decimals: 9,
    baseUnits: stakeBaseUnits("ton", amount).toString(),
    label: `Enter ranked duel: pay ${formatStake(amount, "ton")}`,
  };
}

export async function telegramDailyCapError(wallet: string, asset: "sol" | "usdc" | "ton", amount: number): Promise<string | null> {
  let spentUsd = 0;
  for (const row of await telegramSpendsToday(wallet)) {
    if (row.asset === "ton") {
      spentUsd += Number(row.baseUnits) / 100;
      continue;
    }
    const units = Number(row.baseUnits) / 10 ** stakeDecimals(row.asset);
    const usd = await stakeUsdValue(row.asset, units);
    if (typeof usd === "string") return usd;
    spentUsd += usd;
  }
  const nextUsd = asset === "ton" ? amount : await stakeUsdValue(asset, amount);
  if (typeof nextUsd === "string") return nextUsd;
  if (spentUsd + nextUsd > MAX_DAILY_OUTFLOW_USD) return "This wallet is at today's entry cap. Try again tomorrow.";
  return null;
}

export async function verifyRankedPayment(input: {
  userKey: string;
  signature: string;
  payer: string;
  duel: DuelRow;
}): Promise<{ error: string } | { asset: StakeAsset; baseUnits: bigint }> {
  const asset = duelStakeAsset(input.duel);
  const amount = rankedEntry(input.duel);
  if (isTelegramUser(input.userKey) && asset !== "ton" && asset !== "sol") {
    return { error: "Ranked duels use TON." };
  }
  if (!isTelegramUser(input.userKey) && asset !== "rhive") {
    return { error: "Ranked duels use $RHIVE." };
  }
  if (asset === "rhive") {
    const problem = await verifyEntryPayment({
      signature: input.signature,
      payer: input.payer,
      amountRhive: amount,
      duelId: input.duel.id,
      notBefore: new Date(input.duel.created_at),
    });
    if (problem) return { error: problem };
    return { asset, baseUnits: rhiveToBaseUnits(amount, await rhiveDecimals()) };
  }
  const telegram = telegramAsset(asset);
  if (!telegram) return { error: "This duel has an unknown entry asset." };
  if (telegram === "ton") return { error: "Telegram deposits are confirmed from the duel deposit address." };
  const problem = await verifyTelegramEntryPayment({
    signature: input.signature,
    payer: input.payer,
    asset: telegram,
    amount,
    duelId: input.duel.id,
    notBefore: new Date(input.duel.created_at),
  });
  if (problem) return { error: problem };
  return { asset, baseUnits: stakeBaseUnits(telegram, amount) };
}
