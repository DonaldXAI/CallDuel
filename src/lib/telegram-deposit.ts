import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import QRCode from "qrcode";
import { sql } from "@/lib/db";
import { duelStakeAsset, getDuel, joinDuel, markCreatorPaid, queueOrphanRefund, rankedEntry, type DuelRow } from "@/lib/duels";
import { telegramDailyCapError } from "@/lib/ranked-pay";
import { sessionSecret, type SessionUser } from "@/lib/session";
import { treasuryAddress } from "@/lib/solana-server";
import { recordSpend, signatureUsed } from "@/lib/spends";
import { formatStake, stakeBaseUnits } from "@/lib/stake";
import { findSolEntryDeposit, readSolDeposit, refundSolDeposit, solDepositMemo, solPayUrl, sweepSolDeposit } from "@/lib/stake-server";

export type DepositRole = "creator" | "opponent";

type DepositRow = {
  duel_id: string;
  role: DepositRole;
  user_key: string;
  address: string;
  secret_enc: string;
  amount_lamports: string | number;
  status: string;
  payer: string | null;
  pay_sig: string | null;
  sweep_sig: string | null;
};

async function depositKey() {
  return createHash("sha256").update(`callduel-deposit:${await sessionSecret()}`).digest();
}

async function encryptSecret(secretKey: Uint8Array) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await depositKey(), iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(secretKey)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

async function decryptSecret(payload: string) {
  const raw = Buffer.from(payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", await depositKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return new Uint8Array(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]));
}

async function depositRow(duelId: string, role: DepositRole, userKey: string) {
  const rows = await sql<DepositRow>(
    `select duel_id, role, user_key, address, secret_enc, amount_lamports, status, payer, pay_sig, sweep_sig
       from telegram_deposits where duel_id = $1 and role = $2 and user_key = $3`,
    [duelId, role, userKey],
  );
  return rows[0] ?? null;
}

async function allocateDeposit(duelId: string, role: DepositRole, userKey: string, amount: number) {
  const existing = await depositRow(duelId, role, userKey);
  if (existing) return existing;
  const keypair = Keypair.generate();
  await sql(
    `insert into telegram_deposits (duel_id, role, user_key, address, secret_enc, amount_lamports)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (duel_id, role, user_key) do nothing`,
    [duelId, role, userKey, keypair.publicKey.toBase58(), await encryptSecret(keypair.secretKey), stakeBaseUnits("sol", amount).toString()],
  );
  const stored = await depositRow(duelId, role, userKey);
  if (!stored) throw new Error("Could not create the deposit address.");
  return stored;
}

export async function telegramDepositQuote(duelId: string, amount: number, role: DepositRole, userKey: string) {
  if (!treasuryAddress()) return null;
  const deposit = await allocateDeposit(duelId, role, userKey, amount);
  const payUrl = solPayUrl(deposit.address, amount);
  const qr = await QRCode.toDataURL(payUrl, { margin: 1, width: 240, errorCorrectionLevel: "M" });
  return {
    treasury: deposit.address,
    mint: "SOL",
    stakeAsset: "sol" as const,
    amountRhive: amount,
    decimals: 9,
    baseUnits: stakeBaseUnits("sol", amount).toString(),
    label: `Enter ranked duel: deposit ${formatStake(amount, "sol")}`,
    deposit: true,
    payUrl,
    qr,
  };
}

async function takeDeposit(duel: DuelRow, role: DepositRole, userKey: string) {
  const row = await depositRow(duel.id, role, userKey);
  if (row?.pay_sig && row.payer && row.status !== "refunded") {
    return { signature: row.pay_sig, payer: row.payer, lamports: 0, row, legacy: false };
  }
  if (row) {
    const found = await readSolDeposit(row.address, rankedEntry(duel), new Date(duel.created_at));
    if (!found) return null;
    if (await signatureUsed(found.signature) && row.pay_sig !== found.signature) return null;
    return { ...found, row, legacy: false };
  }
  const found = await findSolEntryDeposit({
    memo: solDepositMemo(duel.id, role),
    amount: rankedEntry(duel),
    notBefore: new Date(duel.created_at),
    alreadyRecorded: signatureUsed,
  });
  return found ? { ...found, lamports: 0, row: null, legacy: true } : null;
}

async function sweepIfNeeded(row: DepositRow) {
  if (row.sweep_sig || row.status === "refunded" || row.status === "swept") return;
  try {
    const signature = await sweepSolDeposit(await decryptSecret(row.secret_enc));
    if (!signature) {
      if (row.pay_sig) {
        await sql(
          `update telegram_deposits set status = 'swept', sweep_sig = coalesce(sweep_sig, 'empty')
            where duel_id = $1 and role = $2 and user_key = $3 and sweep_sig is null`,
          [row.duel_id, row.role, row.user_key],
        );
      }
      return;
    }
    await sql(
      `update telegram_deposits set status = 'swept', sweep_sig = $4
        where duel_id = $1 and role = $2 and user_key = $3 and sweep_sig is null`,
      [row.duel_id, row.role, row.user_key, signature],
    );
  } catch {
    // The next deposit check retries the sweep.
  }
}

export async function sweepOpenDeposits() {
  const rows = await sql<DepositRow>(
    `select duel_id, role, user_key, address, secret_enc, amount_lamports, status, payer, pay_sig, sweep_sig
       from telegram_deposits
      where status = 'received' and sweep_sig is null
      limit 10`,
  );
  for (const row of rows) await sweepIfNeeded(row);
}

async function reclaimExpiredOpponentDeposits() {
  const rows = await sql<DepositRow & { created_at: string; entry_amount_rhive: string | number; stake_asset: string | null }>(
    `select d.duel_id, d.role, d.user_key, d.address, d.secret_enc, d.amount_lamports, d.status, d.payer, d.pay_sig, d.sweep_sig,
            duels.created_at, duels.entry_amount_rhive, duels.stake_asset
       from telegram_deposits d
       join duels on duels.id = d.duel_id
      where d.role = 'opponent'
        and d.status in ('waiting', 'received')
        and duels.opponent_sig is null
        and (
          duels.status <> 'open'
          or duels.reserved_by is distinct from d.user_key
          or duels.reserved_until is null
          or duels.reserved_until < now()
        )
      limit 10`,
  );
  for (const row of rows) {
    const duel = await getDuel(row.duel_id);
    if (duel) await reclaimSolDeposit(duel, "opponent", row.user_key);
  }
}

export async function maintainTelegramDeposits() {
  await sweepOpenDeposits();
  await reclaimExpiredOpponentDeposits();
}

export async function reclaimSolDeposit(duel: DuelRow, role: DepositRole, userKey?: string) {
  if (duelStakeAsset(duel) !== "sol" || rankedEntry(duel) <= 0) return;
  const owner = userKey ?? (role === "creator" ? duel.creator_key : duel.reserved_by);
  if (!owner) return;
  const found = await takeDeposit(duel, role, owner);
  if (!found) return;
  if (found.legacy || found.row?.sweep_sig) {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
    return;
  }
  if (!found.row) return;
  try {
    await refundSolDeposit(await decryptSecret(found.row.secret_enc), found.payer, rankedEntry(duel));
    await sql(
      `update telegram_deposits set status = 'refunded', payer = $4, pay_sig = $5
        where duel_id = $1 and role = $2 and user_key = $3`,
      [duel.id, role, owner, found.payer, found.signature],
    );
  } catch {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: rankedEntry(duel),
      stakeAsset: "sol",
    });
  }
}

async function markReceived(row: DepositRow, payer: string, signature: string) {
  await sql(
    `update telegram_deposits set status = 'received', payer = $4, pay_sig = $5
      where duel_id = $1 and role = $2 and user_key = $3`,
    [row.duel_id, row.role, row.user_key, payer, signature],
  );
}

export async function acceptCreatorDeposit(session: SessionUser, duel: DuelRow) {
  if (!session.userKey.startsWith("tg:") || duel.creator_key !== session.userKey) {
    return { error: "This duel is not waiting for your deposit.", status: 409 as const };
  }
  if (duel.creator_sig) return { duel };
  if (duel.status !== "awaiting_payment" || duelStakeAsset(duel) !== "sol") {
    return { error: "This duel is not waiting for your deposit.", status: 409 as const };
  }
  const found = await takeDeposit(duel, "creator", session.userKey);
  if (!found) return { pending: true as const };
  const dailyError = await telegramDailyCapError(found.payer, "sol", rankedEntry(duel));
  if (dailyError) {
    await reclaimSolDeposit(duel, "creator", session.userKey);
    return { error: dailyError, status: 409 as const };
  }
  await recordSpend({
    signature: found.signature,
    userKey: session.userKey,
    wallet: found.payer,
    baseUnits: stakeBaseUnits("sol", rankedEntry(duel)),
    stakeAsset: "sol",
  });
  if (found.row) await markReceived(found.row, found.payer, found.signature);
  const opened = await markCreatorPaid(duel.id, found.signature, found.payer);
  const fresh = await getDuel(duel.id);
  if (!opened || fresh?.creator_sig !== found.signature) {
    await reclaimSolDeposit(duel, "creator", session.userKey);
    return { error: `This duel can no longer take that deposit. Your ${formatStake(rankedEntry(duel), "sol")} entry is being refunded.`, status: 409 as const };
  }
  if (found.row) await sweepIfNeeded({ ...found.row, status: "received", payer: found.payer, pay_sig: found.signature });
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
  const found = await takeDeposit(duel, "opponent", session.userKey);
  if (!found) return { pending: true as const };
  if (duel.creator_wallet && found.payer === duel.creator_wallet) {
    await reclaimSolDeposit(duel, "opponent", session.userKey);
    return { error: "The same wallet cannot play both sides of a duel. The deposit is being refunded.", status: 409 as const };
  }
  const dailyError = await telegramDailyCapError(found.payer, "sol", rankedEntry(duel));
  if (dailyError) {
    await reclaimSolDeposit(duel, "opponent", session.userKey);
    return { error: dailyError, status: 409 as const };
  }
  await recordSpend({
    signature: found.signature,
    userKey: session.userKey,
    wallet: found.payer,
    baseUnits: stakeBaseUnits("sol", rankedEntry(duel)),
    stakeAsset: "sol",
  });
  if (found.row) await markReceived(found.row, found.payer, found.signature);
  const joined = await joinDuel(duel.id, session, found.signature, netHash, found.payer);
  if ("error" in joined && joined.error) {
    const fresh = await getDuel(duel.id);
    if (fresh?.opponent_sig === found.signature && fresh.opponent_key === session.userKey) return { duel: fresh };
    await reclaimSolDeposit(duel, "opponent", session.userKey);
    return { error: `That duel is no longer open. Your ${formatStake(rankedEntry(duel), "sol")} entry is being refunded.`, status: 409 as const };
  }
  if (found.row) await sweepIfNeeded({ ...found.row, status: "received", payer: found.payer, pay_sig: found.signature });
  return { duel: joined.duel };
}
