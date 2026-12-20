import QRCode from "qrcode";
import { duelStakeAsset, getDuel, joinDuel, markCreatorPaid, queueOrphanRefund, rankedEntry, type DuelRow } from "@/lib/duels";
import { telegramDailyCapError } from "@/lib/ranked-pay";
import { hashNetwork, type SessionUser } from "@/lib/session";
import { treasuryAddress } from "@/lib/solana-server";
import { recordSpend, signatureUsed } from "@/lib/spends";
import { formatStake, stakeBaseUnits } from "@/lib/stake";
import { findSolEntryDeposit, solDepositMemo, solPayUrl } from "@/lib/stake-server";

export type DepositRole = "creator" | "opponent";

export async function telegramDepositQuote(duelId: string, amount: number, role: DepositRole) {
  const treasury = treasuryAddress();
  if (!treasury) return null;
  const memo = solDepositMemo(duelId, role);
  const payUrl = solPayUrl(treasury, amount, memo);
  const qr = await QRCode.toDataURL(payUrl, { margin: 1, width: 240, errorCorrectionLevel: "M" });
  return {
    treasury,
    mint: "SOL",
    stakeAsset: "sol" as const,
    amountRhive: amount,
    decimals: 9,
    baseUnits: stakeBaseUnits("sol", amount).toString(),
    label: `Enter ranked duel: pay ${formatStake(amount, "sol")}`,
    deposit: true,
    memo,
    payUrl,
    qr,
  };
}

async function takeDeposit(duel: DuelRow, role: DepositRole) {
  return findSolEntryDeposit({
    memo: solDepositMemo(duel.id, role),
    amount: rankedEntry(duel),
    notBefore: new Date(duel.created_at),
    alreadyRecorded: signatureUsed,
  });
}

export async function reclaimSolDeposit(duel: DuelRow, role: DepositRole) {
  if (duelStakeAsset(duel) !== "sol" || rankedEntry(duel) <= 0) return;
  const found = await takeDeposit(duel, role);
  if (!found) return;
  await queueOrphanRefund({
    signature: found.signature,
    duelId: duel.id,
    wallet: found.payer,
    amountRhive: rankedEntry(duel),
    stakeAsset: "sol",
  });
}

export async function acceptCreatorDeposit(session: SessionUser, duel: DuelRow) {
  if (!session.userKey.startsWith("tg:") || duel.creator_key !== session.userKey) {
    return { error: "This duel is not waiting for your deposit.", status: 409 as const };
  }
  if (duel.creator_sig) return { duel };
  if (duel.status !== "awaiting_payment" || duelStakeAsset(duel) !== "sol") {
    return { error: "This duel is not waiting for your deposit.", status: 409 as const };
  }
  const found = await takeDeposit(duel, "creator");
  if (!found) return { pending: true as const };
  const dailyError = await telegramDailyCapError(found.payer, "sol", rankedEntry(duel));
  if (dailyError) {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
    return { error: dailyError, status: 409 as const };
  }
  await recordSpend({
    signature: found.signature,
    userKey: session.userKey,
    wallet: found.payer,
    baseUnits: stakeBaseUnits("sol", rankedEntry(duel)),
    stakeAsset: "sol",
  });
  const opened = await markCreatorPaid(duel.id, found.signature, found.payer);
  const fresh = await getDuel(duel.id);
  if (!opened || fresh?.creator_sig !== found.signature) {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
    return { error: `This duel can no longer take that deposit. Your ${formatStake(rankedEntry(duel), "sol")} entry is being refunded.`, status: 409 as const };
  }
  return { duel: fresh };
}

export async function acceptOpponentDeposit(session: SessionUser, duel: DuelRow, netHash: string) {
  if (!session.userKey.startsWith("tg:")) {
    return { error: "This duel is not waiting for your deposit.", status: 409 as const };
  }
  if (duel.opponent_sig && duel.opponent_key === session.userKey) return { duel };
  const reserved = duel.reserved_by === session.userKey && duel.reserved_until && new Date(duel.reserved_until).getTime() > Date.now();
  if (!reserved || duel.status !== "open" || duelStakeAsset(duel) !== "sol") {
    return { error: "Ranked duels are matched automatically. Use Find match.", status: 409 as const };
  }
  const found = await takeDeposit(duel, "opponent");
  if (!found) return { pending: true as const };
  if (duel.creator_wallet && found.payer === duel.creator_wallet) {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
    return { error: "The same wallet cannot play both sides of a duel. The deposit is being refunded.", status: 409 as const };
  }
  const dailyError = await telegramDailyCapError(found.payer, "sol", rankedEntry(duel));
  if (dailyError) {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
    return { error: dailyError, status: 409 as const };
  }
  await recordSpend({
    signature: found.signature,
    userKey: session.userKey,
    wallet: found.payer,
    baseUnits: stakeBaseUnits("sol", rankedEntry(duel)),
    stakeAsset: "sol",
  });
  const joined = await joinDuel(duel.id, session, found.signature, netHash, found.payer);
  if ("error" in joined && joined.error) {
    const fresh = await getDuel(duel.id);
    if (fresh?.opponent_sig === found.signature && fresh.opponent_key === session.userKey) return { duel: fresh };
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
    return { error: `That duel is no longer open. Your ${formatStake(rankedEntry(duel), "sol")} entry is being refunded.`, status: 409 as const };
  }
  return { duel: joined.duel };
}

export async function opponentNetHash(address: string) {
  return hashNetwork(address);
}
