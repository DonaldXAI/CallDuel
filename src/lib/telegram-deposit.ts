import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import QRCode from "qrcode";
import { sql } from "@/lib/db";
import { duelStakeAsset, getDuel, joinDuel, markCreatorPaid, queueOrphanRefund, rankedEntry, type DuelRow } from "@/lib/duels";
import { sessionSecret, type SessionUser } from "@/lib/session";
import { treasuryAddress } from "@/lib/solana-server";
import { recordSpend, signatureUsed } from "@/lib/spends";
import { formatStake, stakeBaseUnits } from "@/lib/stake";
import { findSolEntryDeposit, readSolDeposit, refundSolDeposit, solDepositMemo, solPayUrl, sweepSolDeposit } from "@/lib/stake-server";
import {
  formatTonAmount,
  newTonDepositKey,
  packTonSecret,
  readTonDeposit,
  readTonIncoming,
  refundTonDeposit,
  sameTonAddress,
  sweepTonDeposit,
  tonPayUrl,
  tonTreasuryAddress,
  tonTreasuryConfigured,
  tonUsdPrice,
  usdToNano,
} from "@/lib/ton-server";

export type DepositRole = "creator" | "opponent";

type DepositRow = {
  duel_id: string;
  role: DepositRole;
  user_key: string;
  address: string;
  secret_enc: string;
  amount_lamports: string | number;
  amount_usd: string | number | null;
  chain: string | null;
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
    `select duel_id, role, user_key, address, secret_enc, amount_lamports, amount_usd, chain, status, payer, pay_sig, sweep_sig
       from telegram_deposits where duel_id = $1 and role = $2 and user_key = $3`,
    [duelId, role, userKey],
  );
  return rows[0] ?? null;
}

async function allocateSolDeposit(duelId: string, role: DepositRole, userKey: string, amount: number) {
  const existing = await depositRow(duelId, role, userKey);
  if (existing) return existing;
  const keypair = Keypair.generate();
  await sql(
    `insert into telegram_deposits (duel_id, role, user_key, address, secret_enc, amount_lamports, chain)
     values ($1, $2, $3, $4, $5, $6, 'sol')
     on conflict (duel_id, role, user_key) do nothing`,
    [duelId, role, userKey, keypair.publicKey.toBase58(), await encryptSecret(keypair.secretKey), stakeBaseUnits("sol", amount).toString()],
  );
  const stored = await depositRow(duelId, role, userKey);
  if (!stored) throw new Error("Could not create the deposit address.");
  return stored;
}

async function allocateTonDeposit(duelId: string, role: DepositRole, userKey: string, amountUsd: number) {
  const existing = await depositRow(duelId, role, userKey);
  if (existing) return existing;
  const price = await tonUsdPrice();
  if (price === null) throw new Error("TON price is unavailable. Try a ranked duel again shortly.");
  const nano = usdToNano(amountUsd, price);
  const wallet = await newTonDepositKey();
  await sql(
    `insert into telegram_deposits (duel_id, role, user_key, address, secret_enc, amount_lamports, amount_usd, chain)
     values ($1, $2, $3, $4, $5, $6, $7, 'ton')
     on conflict (duel_id, role, user_key) do nothing`,
    [duelId, role, userKey, wallet.address, await encryptSecret(packTonSecret(wallet)), nano.toString(), amountUsd],
  );
  const stored = await depositRow(duelId, role, userKey);
  if (!stored) throw new Error("Could not create the deposit address.");
  return stored;
}

export async function telegramDepositQuote(duelId: string, amount: number, role: DepositRole, userKey: string) {
  const duel = await getDuel(duelId);
  const asset = duel ? duelStakeAsset(duel) : "ton";
  if (asset === "sol") {
    if (!treasuryAddress()) return null;
    const deposit = await allocateSolDeposit(duelId, role, userKey, amount);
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
  if (asset !== "ton" || !tonTreasuryConfigured()) return null;
  const deposit = await allocateTonDeposit(duelId, role, userKey, amount);
  const nano = BigInt(deposit.amount_lamports);
  const payUrl = tonPayUrl(deposit.address, nano, `callduel:${duelId}`);
  const qr = await QRCode.toDataURL(payUrl, { margin: 1, width: 240, errorCorrectionLevel: "M" });
  return {
    treasury: deposit.address,
    mint: "TON",
    stakeAsset: "ton" as const,
    amountRhive: amount,
    tonAmount: formatTonAmount(nano),
    decimals: 9,
    baseUnits: nano.toString(),
    label: `Enter ranked duel: deposit ${formatStake(amount, "ton")}`,
    deposit: true,
    payUrl,
    qr,
  };
}

export async function tonDepositNano(duelId: string, role: DepositRole, userKey: string | null): Promise<bigint | null> {
  if (!userKey) return null;
  const row = await depositRow(duelId, role, userKey);
  if (!row || row.chain !== "ton") return null;
  return BigInt(row.amount_lamports);
}

async function shortTonNotice(duel: DuelRow, role: DepositRole, userKey: string) {
  const row = await depositRow(duel.id, role, userKey);
  if (!row || row.chain !== "ton") return null;
  const incoming = await readTonIncoming(row.address, new Date(duel.created_at));
  const expected = BigInt(row.amount_lamports);
  if (!incoming || incoming.nano >= expected) return null;
  return `Received ${formatTonAmount(incoming.nano)}, but this entry needs ${formatTonAmount(expected)}. Send the rest to the same address.`;
}

function depositChain(row: DepositRow | null, duel: DuelRow): "sol" | "ton" {
  if (row?.chain === "ton" || duelStakeAsset(duel) === "ton") return "ton";
  return "sol";
}

function usdCents(amount: number): bigint {
  return BigInt(Math.round(amount * 100));
}

async function takeDeposit(duel: DuelRow, role: DepositRole, userKey: string) {
  const row = await depositRow(duel.id, role, userKey);
  if (row?.status === "refunded") return null;
  if (row?.pay_sig && row.payer && row.status !== "refunded") {
    return { signature: row.pay_sig, payer: row.payer, lamports: 0, row, legacy: false };
  }
  if (row) {
    const found = depositChain(row, duel) === "ton"
      ? await readTonDeposit(row.address, BigInt(row.amount_lamports), new Date(duel.created_at)).then((item) => item ? { signature: item.signature, payer: item.payer, lamports: Number(item.nano) } : null)
      : await readSolDeposit(row.address, rankedEntry(duel), new Date(duel.created_at));
    if (!found) return null;
    if (await signatureUsed(found.signature) && row.pay_sig !== found.signature) return null;
    return { ...found, row, legacy: false };
  }
  if (duelStakeAsset(duel) === "ton") return null;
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
    const secret = await decryptSecret(row.secret_enc);
    const signature = row.chain === "ton"
      ? await sweepTonDeposit(secret, `callduel:sweep:${row.duel_id}:${row.role}`)
      : await sweepSolDeposit(secret);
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
    `select duel_id, role, user_key, address, secret_enc, amount_lamports, amount_usd, chain, status, payer, pay_sig, sweep_sig
       from telegram_deposits
      where status = 'received' and sweep_sig is null
      limit 10`,
  );
  for (const row of rows) await sweepIfNeeded(row);
}

async function reclaimExpiredOpponentDeposits() {
  const rows = await sql<DepositRow & { created_at: string; entry_amount_rhive: string | number; stake_asset: string | null }>(
    `select d.duel_id, d.role, d.user_key, d.address, d.secret_enc, d.amount_lamports, d.amount_usd, d.chain, d.status, d.payer, d.pay_sig, d.sweep_sig,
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
    if (duel) await reclaimTelegramDeposit(duel, "opponent", row.user_key);
  }
}

export async function maintainTelegramDeposits() {
  await sweepOpenDeposits();
  await reclaimExpiredOpponentDeposits();
}

export async function reclaimSolDeposit(duel: DuelRow, role: DepositRole, userKey?: string) {
  await reclaimTelegramDeposit(duel, role, userKey);
}

async function refundShortTonDeposit(duel: DuelRow, role: DepositRole, owner: string) {
  const row = await depositRow(duel.id, role, owner);
  if (!row || row.chain !== "ton" || row.status === "refunded" || row.sweep_sig) return;
  const incoming = await readTonIncoming(row.address, new Date(duel.created_at));
  if (!incoming || incoming.nano >= BigInt(row.amount_lamports)) return;
  try {
    const secret = await decryptSecret(row.secret_enc);
    await refundTonDeposit(secret, incoming.payer, incoming.nano, `callduel:refund:${duel.id}:${role}`);
    await sql(
      `update telegram_deposits set status = 'refunded', payer = $4, pay_sig = $5
        where duel_id = $1 and role = $2 and user_key = $3`,
      [duel.id, role, owner, incoming.payer, incoming.signature],
    );
  } catch {
    await queueOrphanRefund({
      signature: incoming.signature,
      duelId: duel.id,
      wallet: incoming.payer,
      amountRhive: Number(incoming.nano),
      stakeAsset: "ton",
    });
  }
}

export async function reclaimTelegramDeposit(duel: DuelRow, role: DepositRole, userKey?: string) {
  const asset = duelStakeAsset(duel);
  if ((asset !== "sol" && asset !== "ton") || rankedEntry(duel) <= 0) return;
  const owner = userKey ?? (role === "creator" ? duel.creator_key : duel.reserved_by);
  if (!owner) return;
  const existing = await depositRow(duel.id, role, owner);
  if (existing?.status === "refunded") return;
  const found = await takeDeposit(duel, role, owner);
  if (!found) {
    if (asset === "ton") await refundShortTonDeposit(duel, role, owner);
    return;
  }
  const refundAmount = asset === "ton" ? Number(found.row?.amount_lamports ?? found.lamports) : rankedEntry(duel);
  if (found.legacy || found.row?.sweep_sig) {
    await queueOrphanRefund({
      signature: found.signature,
      duelId: duel.id,
      wallet: found.payer,
      amountRhive: refundAmount,
      stakeAsset: asset,
    });
    return;
  }
  if (!found.row) return;
  try {
    const secret = await decryptSecret(found.row.secret_enc);
    if (asset === "ton") {
      await refundTonDeposit(secret, found.payer, BigInt(found.row.amount_lamports), `callduel:refund:${duel.id}:${role}`);
    } else {
      await refundSolDeposit(secret, found.payer, rankedEntry(duel));
    }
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
      amountRhive: refundAmount,
      stakeAsset: asset,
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
  const asset = duelStakeAsset(duel);
  if (duel.status !== "awaiting_payment" || (asset !== "sol" && asset !== "ton")) {
    return { error: "This duel is not waiting for your deposit.", status: 409 as const };
  }
  const found = await takeDeposit(duel, "creator", session.userKey);
  if (!found) {
    const notice = asset === "ton" ? await shortTonNotice(duel, "creator", session.userKey) : null;
    return notice ? { pending: true as const, notice } : { pending: true as const };
  }
  const treasury = asset === "ton" ? await tonTreasuryAddress() : null;
  if (treasury && sameTonAddress(found.payer, treasury)) {
    await reclaimTelegramDeposit(duel, "creator", session.userKey);
    return { error: "Pay this entry from your own TON wallet. The treasury wallet cannot enter a duel. The deposit is being refunded.", status: 409 as const };
  }
  await recordSpend({
    signature: found.signature,
    userKey: session.userKey,
    wallet: found.payer,
    baseUnits: asset === "ton" ? usdCents(rankedEntry(duel)) : stakeBaseUnits("sol", rankedEntry(duel)),
    stakeAsset: asset,
  });
  if (found.row) await markReceived(found.row, found.payer, found.signature);
  const opened = await markCreatorPaid(duel.id, found.signature, found.payer);
  const fresh = await getDuel(duel.id);
  if (!opened || fresh?.creator_sig !== found.signature) {
    await reclaimTelegramDeposit(duel, "creator", session.userKey);
    return { error: `This duel can no longer take that deposit. Your ${formatStake(rankedEntry(duel), asset)} entry is being refunded.`, status: 409 as const };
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
  const asset = duelStakeAsset(duel);
  if (!reserved || duel.status !== "open" || (asset !== "sol" && asset !== "ton")) {
    return { error: "Join this ranked duel, or use Find match.", status: 409 as const };
  }
  const found = await takeDeposit(duel, "opponent", session.userKey);
  if (!found) {
    const notice = asset === "ton" ? await shortTonNotice(duel, "opponent", session.userKey) : null;
    return notice ? { pending: true as const, notice } : { pending: true as const };
  }
  const treasury = asset === "ton" ? await tonTreasuryAddress() : null;
  if (treasury && sameTonAddress(found.payer, treasury)) {
    await reclaimTelegramDeposit(duel, "opponent", session.userKey);
    return { error: "Pay this entry from your own TON wallet. The treasury wallet cannot enter a duel. The deposit is being refunded.", status: 409 as const };
  }
  if (duel.creator_wallet && (found.payer === duel.creator_wallet || sameTonAddress(found.payer, duel.creator_wallet))) {
    await reclaimTelegramDeposit(duel, "opponent", session.userKey);
    return { error: "The same wallet cannot play both sides of a duel. The deposit is being refunded.", status: 409 as const };
  }
  await recordSpend({
    signature: found.signature,
    userKey: session.userKey,
    wallet: found.payer,
    baseUnits: asset === "ton" ? usdCents(rankedEntry(duel)) : stakeBaseUnits("sol", rankedEntry(duel)),
    stakeAsset: asset,
  });
  if (found.row) await markReceived(found.row, found.payer, found.signature);
  const joined = await joinDuel(duel.id, session, found.signature, netHash, found.payer);
  if ("error" in joined && joined.error) {
    const fresh = await getDuel(duel.id);
    if (fresh?.opponent_sig === found.signature && fresh.opponent_key === session.userKey) return { duel: fresh };
    await reclaimTelegramDeposit(duel, "opponent", session.userKey);
    return { error: `That duel is no longer open. Your ${formatStake(rankedEntry(duel), asset)} entry is being refunded.`, status: 409 as const };
  }
  if (found.row) await sweepIfNeeded({ ...found.row, status: "received", payer: found.payer, pay_sig: found.signature });
  return { duel: joined.duel };
}
