import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { sql, withConnection } from "@/lib/db";
import { COMMISSION_BPS, OPEN_DUEL_MS, TARGET_COUNT } from "@/lib/cherry";
import { MAX_RUN_TAPS, MIN_HIT_GAP_MS, MIN_RUN_MS, POST_FETCH_MIN_MS, TARGETS_PER_WAVE, hitSlot, playerSeed, reactionFloorMs, reactionsLookAutomated, readWaveState, waveTargets } from "@/lib/game";
import { compareGameScores, gameMeta, parseGameType, type GameType } from "@/lib/games";
import { rhiveToBaseUnits } from "@/lib/rhive";
import { findTreasuryTransfer, rhiveDecimals, sendRhiveFromTreasury, treasuryAddress } from "@/lib/solana-server";
import { parseStakeAsset, playPlatform, samePlatform, winnerStake, type StakeAsset } from "@/lib/stake";
import { findTelegramTreasuryTransfer, sendTelegramStakeFromTreasury, telegramAsset } from "@/lib/stake-server";
import { findTonTransfer, sendTonFromTreasury, tonEarningsAddress, tonTreasuryAddress, tonTreasuryConfigured } from "@/lib/ton-server";
import type { SessionUser } from "@/lib/session";

export type DuelRow = {
  id: string;
  status: string;
  stake_lamports: string | number;
  entry_amount_rhive: string | number;
  stake_asset: string | null;
  seed: string;
  creator_key: string;
  opponent_key: string | null;
  creator_wallet: string | null;
  opponent_wallet: string | null;
  creator_sig: string | null;
  opponent_sig: string | null;
  creator_ms: number | null;
  opponent_ms: number | null;
  winner_key: string | null;
  payout_sig: string | null;
  refund_sig: string | null;
  created_at: string;
  expires_at: string | null;
  creator_hits: number | null;
  opponent_hits: number | null;
  creator_started_at: string | null;
  opponent_started_at: string | null;
  result_recorded: boolean;
  creator_refund_sig: string | null;
  opponent_refund_sig: string | null;
  commission_sig: string | null;
  commission_nano: string | number | null;
  creator_misses: number;
  opponent_misses: number;
  creator_taps: number;
  opponent_taps: number;
  creator_last_hit_at: string | null;
  opponent_last_hit_at: string | null;
  creator_net: string | null;
  opponent_net: string | null;
  creator_target_at: string | null;
  opponent_target_at: string | null;
  creator_fetched_at: string | null;
  opponent_fetched_at: string | null;
  reserved_by: string | null;
  reserved_until: string | null;
  live_at: string | null;
  updated_at: string;
  game_type: string;
  creator_play: string | null;
  opponent_play: string | null;
};

export type PlayerCard = {
  userKey: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
};

export function rankedEntry(row: DuelRow): number {
  return Number(row.entry_amount_rhive ?? 0);
}

export function duelStakeAsset(row: DuelRow): StakeAsset {
  return parseStakeAsset(row.stake_asset) ?? "rhive";
}

export function duelKind(row: DuelRow): "practice" | "free" | "ranked" {
  if (row.status === "practice" || row.id.startsWith("p")) return "practice";
  return rankedEntry(row) > 0 || Number(row.stake_lamports) > 0 ? "ranked" : "free";
}

function reservationOpen(row: DuelRow, viewer: string) {
  return row.reserved_by === viewer && Boolean(row.reserved_until) && new Date(row.reserved_until ?? 0).getTime() > Date.now();
}

export function publicDuel(row: DuelRow, viewer: string) {
  const stake = rankedEntry(row);
  const asset = duelStakeAsset(row);
  const split = asset === "rhive"
    ? { pot: stake * 2, commission: Math.round(stake * 2 * COMMISSION_BPS) / 10_000, winner: stake * 2 - Math.round(stake * 2 * COMMISSION_BPS) / 10_000 }
    : winnerStake(stake, asset);
  const pot = split.pot;
  const commission = split.commission;
  const participant = row.creator_key === viewer || row.opponent_key === viewer;
  const bothScored = row.creator_ms !== null && row.opponent_ms !== null;
  const rankedBlind = duelKind(row) === "ranked" && !bothScored;
  const spectatorBlind = !participant && !bothScored && row.status !== "open" && row.status !== "awaiting_payment";
  const scoreBlind = !bothScored && (row.status === "live" || spectatorBlind);
  const hideCreator = (rankedBlind || spectatorBlind) && row.creator_key !== viewer;
  const hideOpponent = (rankedBlind || spectatorBlind) && row.opponent_key !== viewer;
  const hideRivalScore = scoreBlind && (participant || reservationOpen(row, viewer) || spectatorBlind);
  return {
    id: row.id,
    status: row.status,
    kind: duelKind(row),
    stakeLamports: Number(row.stake_lamports),
    entryAmountRhive: stake,
    stakeAsset: duelStakeAsset(row),
    potRhive: pot,
    commissionRhive: commission,
    winnerRhive: split.winner,
    seed: null,
    creatorKey: hideCreator ? null : row.creator_key,
    opponentKey: hideOpponent ? null : row.opponent_key,
    creatorMs: hideCreator || spectatorBlind || (scoreBlind && row.creator_key !== viewer) ? null : row.creator_ms,
    opponentMs: hideOpponent || spectatorBlind || (scoreBlind && row.opponent_key !== viewer) ? null : row.opponent_ms,
    creatorHits: hideCreator || spectatorBlind || (scoreBlind && row.creator_key !== viewer) ? null : row.creator_hits,
    opponentHits: hideOpponent || spectatorBlind || (scoreBlind && row.opponent_key !== viewer) ? null : row.opponent_hits,
    winnerKey: rankedBlind || spectatorBlind || scoreBlind ? null : row.winner_key,
    youAreCreator: row.creator_key === viewer,
    youReserved: reservationOpen(row, viewer),
    participating: participant,
    yourMs: row.creator_key === viewer ? row.creator_ms : row.opponent_key === viewer ? row.opponent_ms : null,
    theirMs: hideRivalScore ? null : row.creator_key === viewer ? row.opponent_ms : row.opponent_key === viewer ? row.creator_ms : null,
    yourHits: row.creator_key === viewer ? row.creator_hits : row.opponent_key === viewer ? row.opponent_hits : null,
    theirHits: hideRivalScore ? null : row.creator_key === viewer ? row.opponent_hits : row.opponent_key === viewer ? row.creator_hits : null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    gameType: row.game_type || "targets",
    gameLabel: gameMeta(row.game_type).shortLabel,
    scoreLabel: gameMeta(row.game_type).scoreLabel,
    lowerIsBetter: gameMeta(row.game_type).lowerIsBetter,
    durationLabel: gameMeta(row.game_type).shortLabel,
    tie: row.status === "done" && row.opponent_key !== null && row.winner_key === null && row.creator_ms !== null && row.opponent_ms !== null,
    unfinished: row.status === "done" && row.opponent_key !== null && (row.creator_ms === null || row.opponent_ms === null),
  };
}

async function playerCard(userKey: string | null): Promise<PlayerCard | null> {
  if (!userKey) return null;
  const rows = await sql<{ user_key: string; display_name: string; handle: string | null; avatar_url: string | null }>(
    "select user_key, display_name, handle, avatar_url from users where user_key = $1",
    [userKey],
  );
  const row = rows[0];
  if (!row) return { userKey, displayName: "Player", handle: null, avatarUrl: null };
  return {
    userKey: row.user_key,
    displayName: row.display_name,
    handle: row.handle,
    avatarUrl: row.avatar_url,
  };
}

const hiddenPlayer = { userKey: "hidden", displayName: "Rival", handle: null, avatarUrl: null };

export async function duelCard(row: DuelRow, viewer: string | null) {
  const who = viewer ?? "";
  const base = publicDuel(row, who);
  const bothScored = row.creator_ms !== null && row.opponent_ms !== null;
  const rankedBlind = duelKind(row) === "ranked" && !bothScored;
  const spectatorBlind = row.creator_key !== who && row.opponent_key !== who && !bothScored && row.status !== "open" && row.status !== "awaiting_payment";
  const creator = (rankedBlind || spectatorBlind) && row.creator_key !== who ? hiddenPlayer : await playerCard(row.creator_key);
  const opponent = !row.opponent_key
    ? null
    : (rankedBlind || spectatorBlind) && row.opponent_key !== who
      ? hiddenPlayer
      : await playerCard(row.opponent_key);
  return {
    ...base,
    creator,
    opponent,
  };
}

export async function getDuel(id: string): Promise<DuelRow | null> {
  const rows = await sql<DuelRow>("select * from duels where id = $1", [id]);
  return rows[0] ?? null;
}

async function signatureAlreadyPaid(signature: string): Promise<boolean> {
  const rows = await sql<{ signature: string }>(
    `select payout_sig as signature from duels where payout_sig = $1
     union
     select refund_sig as signature from duels where refund_sig = $1
     union
     select creator_refund_sig as signature from duels where creator_refund_sig = $1
     union
     select opponent_refund_sig as signature from duels where opponent_refund_sig = $1
     union
     select refund_sig as signature from orphan_refunds where refund_sig = $1
     limit 1`,
    [signature],
  );
  return rows.length > 0;
}

function settlementMemo(duelId: string, purpose: string) {
  return `callduel:${duelId}:${purpose}`;
}

const settleLocks = globalThis as unknown as { callDuelSettleLocks?: Set<string> };

async function withDuelLock(id: string, fn: () => Promise<void>) {
  settleLocks.callDuelSettleLocks ??= new Set();
  if (settleLocks.callDuelSettleLocks.has(id)) return;
  settleLocks.callDuelSettleLocks.add(id);
  try {
    await withConnection(async (query) => {
      const rows = await query<{ locked: boolean }>(
        "select pg_try_advisory_lock(872341, hashtext($1)) as locked",
        [id],
      );
      if (!rows[0]?.locked) return;
      try {
        await fn();
      } finally {
        await query("select pg_advisory_unlock(872341, hashtext($1))", [id]);
      }
    });
  } finally {
    settleLocks.callDuelSettleLocks.delete(id);
  }
}

async function lockedPay(
  id: string,
  run: () => Promise<void>,
) {
  await withDuelLock(id, run);
}

async function tonNanoFor(duel: DuelRow, role: "creator" | "opponent"): Promise<bigint> {
  const { tonDepositNano } = await import("@/lib/telegram-deposit");
  const owner = role === "creator" ? duel.creator_key : duel.opponent_key;
  const nano = await tonDepositNano(duel.id, role, owner);
  if (!nano || nano <= BigInt(0)) throw new Error("TON deposit amount missing");
  return nano;
}

async function payFromTreasury(input: {
  to: string;
  amountRhive: number;
  asset?: StakeAsset;
  notBefore: Date;
  knownSig: string | null;
  memo: string;
  nano?: bigint;
}): Promise<string> {
  if (input.knownSig) return input.knownSig;
  if (input.asset === "ton") {
    const nano = input.nano ?? BigInt(Math.round(input.amountRhive));
    if (nano <= BigInt(0)) throw new Error("TON payout amount missing");
    const found = await findTonTransfer({
      to: input.to,
      nano,
      comment: input.memo,
      notBefore: input.notBefore,
    });
    if (found) return found;
    return sendTonFromTreasury(input.to, nano, input.memo);
  }
  const telegram = telegramAsset(input.asset ?? "rhive");
  if (telegram) {
    const found = await findTelegramTreasuryTransfer({
      to: input.to,
      asset: telegram,
      amount: input.amountRhive,
      notBefore: input.notBefore,
      memo: input.memo,
      alreadyRecorded: signatureAlreadyPaid,
    });
    if (found) return found;
    return sendTelegramStakeFromTreasury(input.to, telegram, input.amountRhive, input.memo);
  }
  const found = await findTreasuryTransfer({
    to: input.to,
    amountRhive: input.amountRhive,
    notBefore: input.notBefore,
    memo: input.memo,
    alreadyRecorded: signatureAlreadyPaid,
  });
  if (found) return found;
  return sendRhiveFromTreasury(input.to, input.amountRhive, input.memo);
}

export async function refundOrphanPayments() {
  const pending = await sql<{
    signature: string;
    wallet: string;
    amount_rhive: string | number;
    stake_asset: string | null;
    created_at: string;
  }>(`select signature, wallet, amount_rhive, stake_asset, created_at from orphan_refunds where status = 'pending'`);
  for (const row of pending) {
    await lockedPay(`orphan:${row.signature}`, async () => {
      const fresh = await sql<{ status: string }>(
        `select status from orphan_refunds where signature = $1`,
        [row.signature],
      );
      if (fresh[0]?.status !== "pending") return;
      try {
        const sig = await payFromTreasury({
          to: row.wallet,
          amountRhive: Number(row.amount_rhive),
          asset: parseStakeAsset(row.stake_asset) ?? "rhive",
          notBefore: new Date(row.created_at),
          knownSig: null,
          memo: `callduel:orphan:${row.signature}`,
        });
        await sql(
          `update orphan_refunds set status = 'done', refund_sig = $2 where signature = $1 and status = 'pending'`,
          [row.signature, sig],
        );
      } catch {
        // Leave it pending for the next read.
      }
    });
  }
}

export async function queueOrphanRefund(input: {
  signature: string;
  duelId: string;
  wallet: string;
  amountRhive: number;
  stakeAsset?: StakeAsset;
}) {
  await sql(
    `insert into orphan_refunds (signature, duel_id, wallet, amount_rhive, stake_asset, status)
     values ($1, $2, $3, $4, $5, 'pending')
     on conflict (signature) do nothing`,
    [input.signature, input.duelId, input.wallet, input.amountRhive, input.stakeAsset ?? "rhive"],
  );
  await refundOrphanPayments();
}

function rhiveEarningsAddress(): string | null {
  const raw = process.env.RHIVE_EARNINGS_ADDRESS?.trim();
  if (!raw) return null;
  try {
    return new PublicKey(raw).toBase58();
  } catch {
    return null;
  }
}

function rhiveCommission(stake: number) {
  return Math.round(stake * 2 * COMMISSION_BPS) / 10_000;
}

async function payRhiveCommission(duel: DuelRow) {
  if (duelStakeAsset(duel) !== "rhive" || !duel.winner_key || !duel.payout_sig || duel.commission_sig) return;
  const earnings = rhiveEarningsAddress();
  const treasury = treasuryAddress();
  if (!earnings || !treasury || earnings === treasury) return;
  const commission = rhiveCommission(rankedEntry(duel));
  if (commission <= 0) return;
  const decimals = await rhiveDecimals();
  const sig = await payFromTreasury({
    to: earnings,
    amountRhive: commission,
    asset: "rhive",
    notBefore: new Date(duel.created_at),
    knownSig: duel.commission_sig,
    memo: settlementMemo(duel.id, "commission"),
  });
  await sql(
    `update duels set commission_sig = $2, commission_nano = $3, updated_at = now()
      where id = $1 and commission_sig is null`,
    [duel.id, sig, rhiveToBaseUnits(commission, decimals).toString()],
  );
}

async function payTonCommission(duel: DuelRow) {
  if (duelStakeAsset(duel) !== "ton" || !duel.winner_key || duel.commission_sig) return;
  const earnings = tonEarningsAddress();
  const treasury = await tonTreasuryAddress();
  if (!earnings || !treasury || earnings === treasury) return;
  const creatorNano = await tonNanoFor(duel, "creator");
  const opponentNano = await tonNanoFor(duel, "opponent");
  const pot = creatorNano + opponentNano;
  const winnerNano = (pot * BigInt(9000)) / BigInt(10000);
  const commissionNano = pot - winnerNano;
  if (commissionNano <= BigInt(0)) return;
  const sig = await payFromTreasury({
    to: earnings,
    amountRhive: Number(commissionNano),
    asset: "ton",
    notBefore: new Date(duel.created_at),
    knownSig: duel.commission_sig,
    memo: settlementMemo(duel.id, "commission"),
    nano: commissionNano,
  });
  await sql(
    `update duels set commission_sig = $2, commission_nano = $3, updated_at = now()
      where id = $1 and commission_sig is null`,
    [duel.id, sig, commissionNano.toString()],
  );
}

async function payPendingCommissions() {
  const tonReady = Boolean(tonEarningsAddress() && tonTreasuryConfigured());
  const rhiveReady = Boolean(rhiveEarningsAddress() && treasuryAddress());
  if (!tonReady && !rhiveReady) return;
  const rows = await sql<DuelRow>(
    `select * from duels
      where status = 'done' and winner_key is not null and payout_sig is not null and commission_sig is null
        and (
          ($1::boolean and stake_asset = 'ton')
          or ($2::boolean and coalesce(stake_asset, 'rhive') = 'rhive')
        )
      order by updated_at asc
      limit 10`,
    [tonReady, rhiveReady],
  );
  for (const duel of rows) {
    try {
      await lockedPay(duel.id, async () => {
        const current = await getDuel(duel.id);
        if (!current) return;
        if (duelStakeAsset(current) === "ton") await payTonCommission(current);
        else await payRhiveCommission(current);
      });
    } catch {
      // The next read retries the commission transfer.
    }
  }
}

export async function expireStaleDuels() {
  await refundOrphanPayments();
  await payPendingCommissions();
  const { maintainTelegramDeposits } = await import("@/lib/telegram-deposit");
  await maintainTelegramDeposits();
  const unpaid = await sql<DuelRow>(
    `select * from duels
      where status = 'awaiting_payment' and expires_at is not null and expires_at < now()`,
  );
  for (const duel of unpaid) {
    if (duelStakeAsset(duel) === "sol" || duelStakeAsset(duel) === "ton") {
      const { reclaimTelegramDeposit } = await import("@/lib/telegram-deposit");
      await reclaimTelegramDeposit(duel, "creator");
    }
    await sql(
      `update duels set status = 'cancelled', updated_at = now()
        where id = $1 and status = 'awaiting_payment'`,
      [duel.id],
    );
  }
  const stale = await sql<DuelRow>(
    `select * from duels
      where status = 'open' and expires_at is not null and expires_at < now()`,
  );
  for (const duel of stale) {
    await lockedPay(duel.id, async () => {
      const current = await getDuel(duel.id);
      if (!current || current.status !== "open") return;
      const stake = rankedEntry(current);
      const asset = duelStakeAsset(current);
      const treasuryReady = asset === "ton" ? tonTreasuryConfigured() : Boolean(treasuryAddress());
      if (stake > 0 && current.creator_sig && current.creator_wallet && treasuryReady) {
        try {
          const nano = asset === "ton" ? await tonNanoFor(current, "creator") : undefined;
          const sig = await payFromTreasury({
            to: current.creator_wallet,
            amountRhive: nano ? Number(nano) : stake,
            asset,
            notBefore: new Date(current.created_at),
            knownSig: current.refund_sig,
            memo: settlementMemo(current.id, "entry-refund"),
            nano,
          });
          await sql(
            `update duels set status = 'expired', refund_sig = $2, updated_at = now()
              where id = $1 and status = 'open'`,
            [current.id, sig],
          );
        } catch {
          await sql(
            `update duels set status = 'refund_pending', updated_at = now()
              where id = $1 and status = 'open'`,
            [current.id],
          );
        }
      } else {
        await sql(
          `update duels set status = 'expired', updated_at = now()
            where id = $1 and status = 'open'`,
          [current.id],
        );
      }
    });
  }

  const abandoned = await sql<DuelRow>(
    `select * from duels
      where status = 'live'
        and (creator_ms is null or opponent_ms is null)
        and coalesce(live_at, updated_at) < now() - interval '15 minutes'`,
  );
  for (const duel of abandoned) {
    await lockedPay(duel.id, async () => {
      const current = await getDuel(duel.id);
      if (!current || current.status !== "live") return;
      if (current.creator_ms !== null && current.opponent_ms !== null) return;
      const started = current.live_at ?? current.updated_at;
      if (Date.now() - new Date(started).getTime() < 15 * 60 * 1000) return;
      await sql(
        `update duels set status = 'settling', winner_key = null, updated_at = now()
          where id = $1 and status = 'live' and (creator_ms is null or opponent_ms is null)`,
        [current.id],
      );
    });
    await settle(duel.id);
  }

  const pending = await sql<DuelRow>(`select * from duels where status = 'refund_pending'`);
  for (const duel of pending) {
    await lockedPay(duel.id, async () => {
      const current = await getDuel(duel.id);
      if (!current || current.status !== "refund_pending") return;
      const stake = rankedEntry(current);
      const asset = duelStakeAsset(current);
      const treasuryReady = asset === "ton" ? tonTreasuryConfigured() : Boolean(treasuryAddress());
      if (stake > 0 && current.creator_wallet && treasuryReady) {
        try {
          const nano = asset === "ton" ? await tonNanoFor(current, "creator") : undefined;
          const sig = await payFromTreasury({
            to: current.creator_wallet,
            amountRhive: nano ? Number(nano) : stake,
            asset,
            notBefore: new Date(current.created_at),
            knownSig: current.refund_sig,
            memo: settlementMemo(current.id, "entry-refund"),
            nano,
          });
          await sql(
            `update duels set status = 'expired', refund_sig = $2, updated_at = now() where id = $1 and status = 'refund_pending'`,
            [current.id, sig],
          );
        } catch {
          // Leave it pending for the next read.
        }
      }
    });
  }
}

export async function listOpenDuels(viewer: string) {
  await expireStaleDuels();
  return sql<DuelRow>(
    `select * from duels
      where status = 'open' and creator_key <> $1 and coalesce(entry_amount_rhive, 0) = 0
        and (
          ($2 = 'telegram' and creator_key like 'tg:%')
          or ($2 = 'guest' and creator_key like 'guest:%')
          or ($2 = 'cherry' and creator_key not like 'tg:%' and creator_key not like 'guest:%')
        )
      order by created_at desc
      limit 20`,
    [viewer, playPlatform(viewer)],
  );
}

export async function listWaitingPlayers(viewer: string) {
  await expireStaleDuels();
  return sql<{
    duel_id: string;
    display_name: string;
    handle: string | null;
    avatar_url: string | null;
    game_type: string | null;
    entry_amount_rhive: string | number;
    stake_asset: string | null;
    expires_at: string | null;
  }>(
    `select d.id as duel_id, u.display_name, u.handle, u.avatar_url, d.game_type,
            d.entry_amount_rhive, d.stake_asset, d.expires_at
       from duels d
       join users u on u.user_key = d.creator_key
      where d.status = 'open'
        and d.creator_key <> $1
        and (d.reserved_until is null or d.reserved_until < now())
        and (
          ($2 = 'telegram' and d.creator_key like 'tg:%')
          or ($2 = 'guest' and d.creator_key like 'guest:%')
          or ($2 = 'cherry' and d.creator_key not like 'tg:%' and d.creator_key not like 'guest:%')
        )
      order by d.created_at desc
      limit 30`,
    [viewer, playPlatform(viewer)],
  );
}

export async function listMine(viewer: string) {
  return sql<DuelRow>(
    `select * from duels
      where creator_key = $1 or opponent_key = $1
         or (reserved_by = $1 and reserved_until > now() and status = 'open')
      order by created_at desc
      limit 12`,
    [viewer],
  );
}

export async function createDuel(user: SessionUser, entryAmountRhive: number, netHash: string | null, gameType: GameType = "targets", stakeAsset: StakeAsset = "rhive") {
  const id = randomBytes(8).toString("hex");
  const seed = randomBytes(16).toString("hex");
  const paid = entryAmountRhive > 0;
  const expires = new Date(Date.now() + OPEN_DUEL_MS);
  await sql(
    `insert into duels (id, status, stake_lamports, entry_amount_rhive, stake_asset, seed, creator_key, creator_wallet, expires_at, creator_net, game_type)
     values ($1, $2, 0, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [id, paid ? "awaiting_payment" : "open", entryAmountRhive, paid ? stakeAsset : "rhive", seed, user.userKey, user.paymentWallet ?? user.wallet, expires, netHash, gameType],
  );
  return getDuel(id);
}

export async function markCreatorPaid(id: string, signature: string, wallet?: string | null) {
  const updated = await sql<DuelRow>(
    `update duels set status = 'open', creator_sig = $2, creator_wallet = coalesce($3, creator_wallet), updated_at = now()
      where id = $1 and status = 'awaiting_payment'
      returning *`,
    [id, signature, wallet ?? null],
  );
  return Boolean(updated[0]);
}

async function rankedPlayedToday(userKey: string) {
  const today = await sql<{ count: string }>(
    `select count(*)::text as count from duels
      where entry_amount_rhive > 0
        and created_at > now() - interval '24 hours'
        and (creator_key = $1 or opponent_key = $1)
        and status in ('live', 'settling', 'paying', 'payout_pending', 'done')`,
    [userKey],
  );
  return Number(today[0]?.count ?? 0);
}

async function rankedBusy(userKey: string, exceptId?: string) {
  const rows = await sql<{ count: string }>(
    `select count(*)::text as count from duels
      where entry_amount_rhive > 0
        and status in ('awaiting_payment', 'open', 'live', 'settling', 'paying', 'payout_pending', 'refund_pending')
        and (creator_key = $1 or opponent_key = $1 or reserved_by = $1)
        and ($2::text is null or id <> $2)`,
    [userKey, exceptId ?? null],
  );
  return Number(rows[0]?.count ?? 0) > 0;
}

async function pairPlayedToday(creatorKey: string, opponentKey: string) {
  const recent = await sql<{ count: string }>(
    `select count(*)::text as count from duels
      where entry_amount_rhive > 0
        and created_at > now() - interval '24 hours'
        and status in ('live', 'settling', 'paying', 'payout_pending', 'done')
        and (
          (creator_key = $1 and opponent_key = $2)
          or (creator_key = $2 and opponent_key = $1)
        )`,
    [creatorKey, opponentKey],
  );
  return Number(recent[0]?.count ?? 0) >= 1;
}

export async function reserveRankedMatch(user: SessionUser, entryAmountRhive: number, _netHash: string | null, gameType: GameType | "all" = "all", stakeAsset: StakeAsset = "rhive") {
  await expireStaleDuels();
  if ((await rankedPlayedToday(user.userKey)) >= 8) {
    return { error: "This account already played eight ranked duels today." };
  }
  const held = await sql<DuelRow>(
    `select * from duels
      where status = 'open' and reserved_by = $1 and reserved_until > now() and entry_amount_rhive = $2
        and coalesce(stake_asset, 'rhive') = $4
        and ($3 = 'all' or game_type = $3)
        and (
          ($5 = 'telegram' and creator_key like 'tg:%')
          or ($5 = 'cherry' and creator_key not like 'tg:%' and creator_key not like 'guest:%')
        )
      limit 1`,
    [user.userKey, entryAmountRhive, gameType, stakeAsset, playPlatform(user.userKey)],
  );
  if (held[0]) return { duel: held[0] };
  if (await rankedBusy(user.userKey)) {
    return { error: "Finish or cancel your current ranked duel before finding another." };
  }
  const wallet = user.paymentWallet ?? user.wallet;
  const candidates = await sql<DuelRow>(
    `select * from duels
      where status = 'open'
        and entry_amount_rhive = $1
        and coalesce(stake_asset, 'rhive') = $4
        and creator_key <> $2
        and (reserved_until is null or reserved_until < now() or reserved_by = $2)
        and ($3 = 'all' or game_type = $3)
        and (
          ($5 = 'telegram' and creator_key like 'tg:%')
          or ($5 = 'cherry' and creator_key not like 'tg:%' and creator_key not like 'guest:%')
        )
      order by random()`,
    [entryAmountRhive, user.userKey, gameType, stakeAsset, playPlatform(user.userKey)],
  );
  const eligible: DuelRow[] = [];
  for (const duel of candidates) {
    if (wallet && duel.creator_wallet && wallet === duel.creator_wallet) continue;
    if (await pairPlayedToday(duel.creator_key, user.userKey)) continue;
    if ((await rankedPlayedToday(duel.creator_key)) >= 8) continue;
    eligible.push(duel);
  }
  if (eligible.length === 0) {
    return { error: "No ranked match is waiting at that entry. Create one and wait for an opponent." };
  }
  for (const duel of eligible) {
    const claimed = await sql<DuelRow>(
      `update duels
          set reserved_by = $2, reserved_until = now() + ($3::text)::interval, updated_at = now()
        where id = $1
          and status = 'open'
          and (reserved_until is null or reserved_until < now() or reserved_by = $2)
        returning *`,
      [duel.id, user.userKey, playPlatform(user.userKey) === "telegram" ? "15 minutes" : "3 minutes"],
    );
    if (claimed[0]) return { duel: claimed[0] };
  }
  return { error: "No ranked match is waiting at that entry. Create one and wait for an opponent." };
}

export async function reserveRankedDuel(user: SessionUser, duelId: string) {
  await expireStaleDuels();
  if ((await rankedPlayedToday(user.userKey)) >= 8) {
    return { error: "This account already played eight ranked duels today." };
  }
  const duel = await getDuel(duelId);
  if (!duel || duel.status !== "open" || rankedEntry(duel) <= 0) {
    return { error: "That ranked duel is no longer waiting." };
  }
  if (duel.creator_key === user.userKey) return { error: "You cannot join your own duel." };
  if (!samePlatform(duel.creator_key, user.userKey)) return { error: "That duel is not open in this app." };
  if (duel.reserved_by === user.userKey && duel.reserved_until && new Date(duel.reserved_until).getTime() > Date.now()) {
    return { duel };
  }
  if (await rankedBusy(user.userKey, duel.id)) {
    return { error: "Finish or cancel your current ranked duel before finding another." };
  }
  const wallet = user.paymentWallet ?? user.wallet;
  if (wallet && duel.creator_wallet && wallet === duel.creator_wallet) {
    return { error: "The same wallet cannot play both sides of a duel." };
  }
  if (await pairPlayedToday(duel.creator_key, user.userKey)) {
    return { error: "These two accounts already played a ranked duel today." };
  }
  if ((await rankedPlayedToday(duel.creator_key)) >= 8) {
    return { error: "That player already played eight ranked duels today." };
  }
  const claimed = await sql<DuelRow>(
    `update duels
        set reserved_by = $2, reserved_until = now() + ($3::text)::interval, updated_at = now()
      where id = $1
        and status = 'open'
        and (reserved_until is null or reserved_until < now() or reserved_by = $2)
      returning *`,
    [duel.id, user.userKey, playPlatform(user.userKey) === "telegram" ? "15 minutes" : "3 minutes"],
  );
  if (!claimed[0]) return { error: "Someone else is already joining this duel." };
  return { duel: claimed[0] };
}

export async function joinDuel(id: string, user: SessionUser, signature: string | null, netHash: string | null, payerWallet?: string | null) {
  await expireStaleDuels();
  const duel = await getDuel(id);
  if (!duel || duel.status !== "open") return { error: "That duel is no longer open." };
  if (duel.creator_key === user.userKey) return { error: "You cannot join your own duel." };
  if (!samePlatform(duel.creator_key, user.userKey)) return { error: "That duel is not open in this app." };
  const joinerWallet = payerWallet ?? user.paymentWallet ?? user.wallet;
  if (duel.creator_wallet && joinerWallet && duel.creator_wallet === joinerWallet) {
    return { error: "The same wallet cannot play both sides of a duel." };
  }
  if (rankedEntry(duel) > 0) {
    if (await pairPlayedToday(duel.creator_key, user.userKey)) {
      return { error: "These two accounts already played a ranked duel today." };
    }
    if ((await rankedPlayedToday(user.userKey)) >= 8 || (await rankedPlayedToday(duel.creator_key)) >= 8) {
      return { error: "This account already played eight ranked duels today." };
    }
    const reserved = duel.reserved_by === user.userKey && duel.reserved_until && new Date(duel.reserved_until).getTime() > Date.now();
    if (!reserved) return { error: "Join this ranked duel, or use Find match." };
  }
  const stake = rankedEntry(duel);
  if (stake > 0 && !signature) return { error: "This duel needs an entry payment." };
  if (stake > 0 && (await rankedBusy(user.userKey, id))) {
    return { error: "Finish or cancel your current ranked duel before joining another." };
  }
  const updated = stake > 0
    ? await sql<DuelRow>(
        `update duels
            set status = 'live', opponent_key = $2, opponent_wallet = $3, opponent_sig = $4, opponent_net = $5, live_at = now(), updated_at = now()
          where id = $1 and status = 'open' and reserved_by = $2 and reserved_until > now()
          returning *`,
        [id, user.userKey, joinerWallet, signature, netHash],
      )
    : await sql<DuelRow>(
        `update duels
            set status = 'live', opponent_key = $2, opponent_wallet = $3, opponent_sig = $4, opponent_net = $5, live_at = now(), updated_at = now()
          where id = $1 and status = 'open'
          returning *`,
        [id, user.userKey, joinerWallet, signature, netHash],
      );
  if (!updated[0]) return { error: "Someone else joined this duel first." };
  return { duel: updated[0] };
}

export async function updateProgress(id: string, user: SessionUser, hits: number) {
  void id;
  void user;
  void hits;
  return { error: "Hits are recorded one target at a time." };
}

async function recordResult(userKey: string, won: boolean, ms: number, trackBest: boolean) {
  await sql(
    `update users
        set wins = wins + $2,
            losses = losses + $3,
            best_ms = case when $5 and (best_ms is null or $4 < best_ms) then $4 else best_ms end,
            updated_at = now()
      where user_key = $1`,
    [userKey, won ? 1 : 0, won ? 0 : 1, ms, trackBest],
  );
}

function winnerFor(duel: DuelRow): string | null {
  if (duel.creator_ms === null || duel.opponent_ms === null || !duel.opponent_key) return null;
  const result = compareGameScores(duel.game_type, duel.creator_ms, duel.opponent_ms);
  if (result === "tie") return null;
  return result === "creator" ? duel.creator_key : duel.opponent_key;
}

async function assignWinner(id: string) {
  const duel = await getDuel(id);
  if (!duel || duel.status !== "live" || duel.creator_ms === null || duel.opponent_ms === null) return;
  await sql(
    `update duels
        set status = 'settling', winner_key = $2, updated_at = now()
      where id = $1
        and status = 'live'
        and creator_ms is not null
        and opponent_ms is not null`,
    [id, winnerFor(duel)],
  );
}

export async function startRun(id: string, user: SessionUser) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  if (duel.status !== "live" && duel.status !== "practice") return { error: "This duel is not in play." };
  if ((duel.game_type || "targets") !== "targets") return { error: "This duel uses a different game." };
  if (duel.creator_key === user.userKey) {
    if (duel.creator_ms !== null) return { error: "This run is already scored." };
    await sql(
      `update duels
          set creator_started_at = coalesce(creator_started_at, now()),
              creator_target_at = coalesce(creator_target_at, now()),
              updated_at = now()
        where id = $1`,
      [id],
    );
  } else if (duel.opponent_key === user.userKey) {
    if (duel.opponent_ms !== null) return { error: "This run is already scored." };
    await sql(
      `update duels
          set opponent_started_at = coalesce(opponent_started_at, now()),
              opponent_target_at = coalesce(opponent_target_at, now()),
              updated_at = now()
        where id = $1`,
      [id],
    );
  } else {
    return { error: "You are not in this duel." };
  }
  const fresh = await getDuel(id);
  const started = fresh?.creator_key === user.userKey ? fresh.creator_started_at : fresh?.opponent_started_at;
  if (!fresh || !started) return { error: "The run could not be started." };
  const hits = fresh.creator_key === user.userKey ? fresh.creator_hits ?? 0 : fresh.opponent_hits ?? 0;
  if (hits >= TARGET_COUNT) {
    const finished = await finishTargetsRun(fresh, user, fresh.creator_key === user.userKey);
    if ("error" in finished && finished.error) return { error: finished.error };
    return { error: "This run is already scored." };
  }
  const shown = fresh.creator_key === user.userKey ? fresh.creator_target_at : fresh.opponent_target_at;
  const waitMs = Math.max(0, reactionFloorMs(playerSeed(fresh.seed, user.userKey), hits) - (shown ? Date.now() - new Date(shown).getTime() : 0));
  return { startedAt: started, hits, waitMs, target: null };
}

function runSeed(duel: DuelRow, userKey: string) {
  return playerSeed(duel.seed, userKey);
}

export async function claimTarget(id: string, user: SessionUser) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  if (duel.status !== "live" && duel.status !== "practice") return { error: "This duel is not in play." };
  if ((duel.game_type || "targets") !== "targets") return { error: "This duel uses a different game." };
  const creator = duel.creator_key === user.userKey;
  if (!creator && duel.opponent_key !== user.userKey) return { error: "You are not in this duel." };
  const started = creator ? duel.creator_started_at : duel.opponent_started_at;
  if (!started) return { error: "Start the run before loading a target." };
  const hits = (creator ? duel.creator_hits : duel.opponent_hits) ?? 0;
  if (hits >= TARGET_COUNT) {
    const scored = creator ? duel.creator_ms : duel.opponent_ms;
    if (scored === null) {
      const finished = await finishTargetsRun(duel, user, creator);
      if ("error" in finished && finished.error) return { error: finished.error };
    }
    return { error: "This run is already scored." };
  }
  const shown = creator ? duel.creator_target_at : duel.opponent_target_at;
  const visibleFor = shown ? Date.now() - new Date(shown).getTime() : 0;
  const seed = runSeed(duel, user.userKey);
  const floor = reactionFloorMs(seed, hits);
  const state = readWaveState(creator ? duel.creator_play : duel.opponent_play);
  if (visibleFor < floor) return { waitMs: floor - visibleFor, hits, mask: state.mask, targets: null };
  const column = creator ? "creator_fetched_at" : "opponent_fetched_at";
  await sql(
    `update duels set ${column} = coalesce(${column}, now()), updated_at = now() where id = $1`,
    [id],
  );
  return { waitMs: 0, hits, mask: state.mask, targets: waveTargets(seed, state.wave) };
}

export async function recordHit(id: string, user: SessionUser, x: number, y: number) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  if (duel.status !== "live" && duel.status !== "practice") return { error: "This duel is not in play." };
  if ((duel.game_type || "targets") !== "targets") return { error: "This duel uses a different game." };
  const creator = duel.creator_key === user.userKey;
  const opponent = duel.opponent_key === user.userKey;
  if (!creator && !opponent) return { error: "You are not in this duel." };
  const started = creator ? duel.creator_started_at : duel.opponent_started_at;
  if (!started) return { error: "Start the run before tapping." };
  const elapsed = Date.now() - new Date(started).getTime();
  if (elapsed > 125_000) return { error: "The run time is not plausible." };
  const hits = (creator ? duel.creator_hits : duel.opponent_hits) ?? 0;
  const misses = (creator ? duel.creator_misses : duel.opponent_misses) ?? 0;
  const taps = (creator ? duel.creator_taps : duel.opponent_taps) ?? 0;
  const alreadyScored = creator ? duel.creator_ms : duel.opponent_ms;
  if (hits >= TARGET_COUNT && alreadyScored !== null) return { error: "This run is already scored." };
  if (hits >= TARGET_COUNT) return finishTargetsRun(duel, user, creator);
  if (taps >= MAX_RUN_TAPS) return { error: "Too many taps for one run." };
  const lastHit = creator ? duel.creator_last_hit_at : duel.opponent_last_hit_at;
  if (lastHit && Date.now() - new Date(lastHit).getTime() < MIN_HIT_GAP_MS) {
    return { ignored: true, hits, misses, target: null };
  }
  const fetchedAt = creator ? duel.creator_fetched_at : duel.opponent_fetched_at;
  if (!fetchedAt) return { error: "Load the target before tapping." };
  const reactionMs = Date.now() - new Date(fetchedAt).getTime();
  if (reactionMs < POST_FETCH_MIN_MS) {
    return { ignored: true, hits, misses, target: null };
  }
  const shownAt = creator ? duel.creator_target_at : duel.opponent_target_at;
  const visibleFor = shownAt ? Date.now() - new Date(shownAt).getTime() : 0;
  const seed = runSeed(duel, user.userKey);
  if (visibleFor < reactionFloorMs(seed, hits)) {
    return { ignored: true, hits, misses, target: null };
  }
  const playColumn = creator ? "creator_play" : "opponent_play";
  const previousPlay = creator ? duel.creator_play : duel.opponent_play;
  const state = readWaveState(previousPlay);
  const slot = hitSlot(seed, state.wave, state.mask, x, y);
  const scoredHit = slot >= 0;
  const nextMask = scoredHit ? state.mask | (1 << slot) : 0;
  const waveCleared = scoredHit && nextMask === (1 << TARGETS_PER_WAVE) - 1;
  const nextHits = !scoredHit ? 0 : waveCleared ? hits + 1 : hits;
  const nextMisses = scoredHit ? misses : misses + 1;
  const nextState = !scoredHit || waveCleared ? { wave: state.wave + 1, mask: 0 } : { wave: state.wave, mask: nextMask };
  const nextPlay = JSON.stringify(nextState);
  const waveChanged = !scoredHit || waveCleared;
  const hitColumn = creator ? "creator_hits" : "opponent_hits";
  const missColumn = creator ? "creator_misses" : "opponent_misses";
  const tapColumn = creator ? "creator_taps" : "opponent_taps";
  const lastColumn = creator ? "creator_last_hit_at" : "opponent_last_hit_at";
  const saved = await sql<DuelRow>(
    `update duels
        set ${hitColumn} = $2,
            ${missColumn} = $3,
            ${tapColumn} = ${tapColumn} + 1,
            ${playColumn} = $7,
            ${lastColumn} = case when $4 then now() else ${lastColumn} end,
            ${creator ? "creator_target_at" : "opponent_target_at"} = case when $8 then now() else ${creator ? "creator_target_at" : "opponent_target_at"} end,
            ${creator ? "creator_fetched_at" : "opponent_fetched_at"} = case when $8 then null else ${creator ? "creator_fetched_at" : "opponent_fetched_at"} end,
            updated_at = now()
      where id = $1
        and ${hitColumn} is not distinct from $5
        and ${tapColumn} = $6
        and ${playColumn} is not distinct from $9
      returning *`,
    [id, nextHits, nextMisses, scoredHit, creator ? duel.creator_hits : duel.opponent_hits, taps, nextPlay, waveChanged, previousPlay],
  );
  if (!saved[0]) return { error: "That tap arrived out of order. Try the target again." };
  if (scoredHit) {
    await sql(
      `insert into duel_reactions (duel_id, user_key, hit_index, reaction_ms)
       values ($1, $2, $3, $4)
       on conflict (duel_id, user_key, hit_index) do nothing`,
      [id, user.userKey, state.wave * TARGETS_PER_WAVE + slot, Math.round(reactionMs)],
    );
  }
  if (nextHits < TARGET_COUNT) {
    return {
      hit: scoredHit,
      miss: !scoredHit,
      hits: nextHits,
      mask: nextState.mask,
      misses: nextMisses,
      waitMs: waveChanged ? reactionFloorMs(seed, nextHits) : 0,
      targets: waveChanged ? null : waveTargets(seed, nextState.wave),
      done: false,
    };
  }
  const finished = await finishTargetsRun(saved[0], user, creator);
  if ("error" in finished && finished.error) return { error: finished.error };
  return { hit: true, miss: false, hits: nextHits, mask: 7, misses: nextMisses, targets: null, done: true, ms: finished.ms, duel: finished.duel };
}

async function finishTargetsRun(duel: DuelRow, user: SessionUser, creator: boolean) {
  const started = creator ? duel.creator_started_at : duel.opponent_started_at;
  if (!started) return { error: "Start the run before tapping." };
  const elapsed = Date.now() - new Date(started).getTime();
  const samples = await sql<{ reaction_ms: number }>(
    `select reaction_ms from duel_reactions where duel_id = $1 and user_key = $2 order by hit_index`,
    [duel.id, user.userKey],
  );
  if (duel.status !== "practice" && reactionsLookAutomated(samples.map((row) => Number(row.reaction_ms)))) {
    return { error: "This run did not look like a live tap sequence." };
  }
  const ms = Math.round(elapsed);
  if (ms < MIN_RUN_MS) return { error: "The run finished faster than the server timing allows." };
  const finished = await submitScore(duel.id, user, ms);
  if ("error" in finished && finished.error) return { error: finished.error };
  return { ms, duel: finished.duel };
}

export function serverElapsedMs(duel: DuelRow, userKey: string): number | null {
  const started = duel.creator_key === userKey ? duel.creator_started_at : duel.opponent_key === userKey ? duel.opponent_started_at : null;
  if (!started) return null;
  return Date.now() - new Date(started).getTime();
}

async function recordResultsIfNeeded(duel: DuelRow) {
  const recorded = await sql<DuelRow>(
    `update duels set result_recorded = true, updated_at = now()
      where id = $1 and result_recorded = false
      returning *`,
    [duel.id],
  );
  if (!recorded[0]) return;
  const trackBest = (duel.game_type || "targets") === "targets";
  if (duel.winner_key && duel.opponent_key && duel.creator_ms !== null && duel.opponent_ms !== null) {
    const loser = duel.winner_key === duel.creator_key ? duel.opponent_key : duel.creator_key;
    await recordResult(duel.winner_key, true, duel.winner_key === duel.creator_key ? duel.creator_ms : duel.opponent_ms, trackBest);
    await recordResult(loser, false, loser === duel.creator_key ? duel.creator_ms : duel.opponent_ms, trackBest);
  } else if (trackBest && duel.opponent_key && duel.creator_ms !== null && duel.opponent_ms !== null) {
    await sql(
      `update users set best_ms = case when best_ms is null or $2 < best_ms then $2 else best_ms end, updated_at = now() where user_key = $1`,
      [duel.creator_key, duel.creator_ms],
    );
    await sql(
      `update users set best_ms = case when best_ms is null or $2 < best_ms then $2 else best_ms end, updated_at = now() where user_key = $1`,
      [duel.opponent_key, duel.opponent_ms],
    );
  }
}

export async function finishIfReady(id: string) {
  await assignWinner(id);
  await settle(id);
  return getDuel(id);
}

export async function submitScore(id: string, user: SessionUser, ms: number) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  const isCreator = duel.creator_key === user.userKey;
  const isOpponent = duel.opponent_key === user.userKey;
  if (!isCreator && !isOpponent) return { error: "You are not in this duel." };

  if (duel.status === "practice") {
    if (duel.creator_ms !== null) return { error: "This run is already scored." };
    if (!duel.creator_started_at) return { error: "Start the run before submitting." };
    const saved = await sql<DuelRow>(
      `update duels set creator_ms = $2, creator_hits = $3, status = 'done', updated_at = now()
        where id = $1 and status = 'practice' and creator_ms is null
        returning *`,
      [id, ms, TARGET_COUNT],
    );
    if (!saved[0]) return { error: "This run is already scored." };
    return { duel: await getDuel(id) };
  }

  if (duel.status !== "live") return { error: "This duel is not in play." };
  if (isCreator && duel.creator_ms !== null) return { error: "You already submitted this run." };
  if (isOpponent && duel.opponent_ms !== null) return { error: "You already submitted this run." };
  if (isCreator && !duel.creator_started_at) return { error: "Start the run before submitting." };
  if (isOpponent && !duel.opponent_started_at) return { error: "Start the run before submitting." };

  const saved = isCreator
    ? await sql<DuelRow>(
        `update duels set creator_ms = $2, creator_hits = $3, updated_at = now()
          where id = $1 and status = 'live' and creator_ms is null
          returning *`,
        [id, ms, TARGET_COUNT],
      )
    : await sql<DuelRow>(
        `update duels set opponent_ms = $2, opponent_hits = $3, updated_at = now()
          where id = $1 and status = 'live' and opponent_ms is null
          returning *`,
        [id, ms, TARGET_COUNT],
      );
  if (!saved[0]) return { error: "You already submitted this run." };

  return { duel: await finishIfReady(id) };
}

export async function settle(id: string) {
  const { sweepOpenDeposits } = await import("@/lib/telegram-deposit");
  await sweepOpenDeposits();
  await withDuelLock(id, async () => {
    await assignWinner(id);
    const pending = await getDuel(id);
    if (!pending) return;
    if (pending.status === "settling" || pending.status === "paying" || pending.status === "payout_pending") {
      await recordResultsIfNeeded(pending);
    }
    const claimed = await sql<DuelRow>(
      `update duels set status = 'paying', updated_at = now()
        where id = $1 and status in ('settling', 'payout_pending', 'paying')
        returning *`,
      [id],
    );
    const duel = claimed[0];
    if (!duel) return;
    const stake = rankedEntry(duel);
    if (stake <= 0) {
      await sql(`update duels set status = 'done', updated_at = now() where id = $1 and status = 'paying'`, [id]);
      return;
    }
    const asset = duelStakeAsset(duel);
    const split = asset === "rhive"
      ? { winner: stake * 2 - Math.round(stake * 2 * COMMISSION_BPS) / 10_000 }
      : winnerStake(stake, asset);
    const creatorNano = asset === "ton" ? await tonNanoFor(duel, "creator") : undefined;
    const opponentNano = asset === "ton" ? await tonNanoFor(duel, "opponent") : undefined;
    const winnerNano = creatorNano && opponentNano ? ((creatorNano + opponentNano) * BigInt(9000)) / BigInt(10000) : undefined;
    const notBefore = new Date(duel.created_at);
    try {
      if (!duel.winner_key) {
        if (!duel.creator_wallet || !duel.opponent_wallet) throw new Error("Refund wallet missing");
        const creatorSig = await payFromTreasury({
          to: duel.creator_wallet,
          amountRhive: creatorNano ? Number(creatorNano) : stake,
          asset: duelStakeAsset(duel),
          notBefore,
          knownSig: duel.creator_refund_sig,
          memo: settlementMemo(id, "creator-refund"),
          nano: creatorNano,
        });
        await sql(
          `update duels set creator_refund_sig = $2, updated_at = now() where id = $1 and creator_refund_sig is null`,
          [id, creatorSig],
        );
        const current = await getDuel(id);
        const opponentSig = await payFromTreasury({
          to: duel.opponent_wallet,
          amountRhive: opponentNano ? Number(opponentNano) : stake,
          asset: duelStakeAsset(duel),
          notBefore,
          knownSig: current?.opponent_refund_sig ?? null,
          memo: settlementMemo(id, "opponent-refund"),
          nano: opponentNano,
        });
        await sql(
          `update duels set opponent_refund_sig = $2, updated_at = now() where id = $1 and opponent_refund_sig is null`,
          [id, opponentSig],
        );
        await sql(`update duels set status = 'done', updated_at = now() where id = $1 and status = 'paying'`, [id]);
        return;
      }
      const winnerWallet = duel.winner_key === duel.creator_key ? duel.creator_wallet : duel.opponent_wallet;
      if (!winnerWallet) throw new Error("Winner wallet missing");
      const sig = await payFromTreasury({
        to: winnerWallet,
        amountRhive: winnerNano ? Number(winnerNano) : split.winner,
        asset,
        notBefore,
        knownSig: duel.payout_sig,
        memo: settlementMemo(id, "payout"),
        nano: winnerNano,
      });
      await sql(
        `update duels set status = 'done', payout_sig = $2, updated_at = now() where id = $1 and status = 'paying'`,
        [id, sig],
      );
      const paid = await getDuel(id);
      if (paid) {
        try {
          await payTonCommission(paid);
          await payRhiveCommission(paid);
        } catch {
          // The winner is paid. The commission transfer retries on the next read.
        }
      }
    } catch {
      await sql(`update duels set status = 'payout_pending', updated_at = now() where id = $1 and status = 'paying'`, [id]);
    }
  });
}

export async function cancelOpen(id: string, user: SessionUser) {
  const claimed = await sql<DuelRow>(
    `update duels set status = 'cancelling', updated_at = now()
      where id = $1 and creator_key = $2 and status in ('open', 'awaiting_payment', 'cancelling')
      returning *`,
    [id, user.userKey],
  );
  const duel = claimed[0];
  if (!duel) {
    const current = await getDuel(id);
    if (!current || current.creator_key !== user.userKey) return { error: "Only the creator can cancel." };
    return { error: "This duel can no longer be cancelled." };
  }
  const stake = rankedEntry(duel);
  if (stake > 0 && !duel.creator_sig && (duelStakeAsset(duel) === "sol" || duelStakeAsset(duel) === "ton")) {
    const { reclaimTelegramDeposit } = await import("@/lib/telegram-deposit");
    await reclaimTelegramDeposit(duel, "creator");
  }
  const cancelAsset = duelStakeAsset(duel);
  const cancelTreasury = cancelAsset === "ton" ? tonTreasuryConfigured() : Boolean(treasuryAddress());
  if (stake > 0 && duel.creator_sig && duel.creator_wallet && cancelTreasury) {
    try {
      const nano = cancelAsset === "ton" ? await tonNanoFor(duel, "creator") : undefined;
      const sig = await payFromTreasury({
        to: duel.creator_wallet,
        amountRhive: nano ? Number(nano) : stake,
        asset: cancelAsset,
        notBefore: new Date(duel.created_at),
        knownSig: duel.refund_sig,
        memo: settlementMemo(duel.id, "entry-refund"),
        nano,
      });
      await sql(
        `update duels set status = 'cancelled', refund_sig = $2, updated_at = now()
          where id = $1 and status = 'cancelling'`,
        [id, sig],
      );
    } catch {
      return { error: "The refund could not be sent. Try again shortly." };
    }
  } else {
    await sql(`update duels set status = 'cancelled', updated_at = now() where id = $1 and status = 'cancelling'`, [id]);
  }
  return { duel: await getDuel(id) };
}

export async function createPractice(user: SessionUser, gameType: GameType = "targets") {
  const id = `p${randomBytes(7).toString("hex")}`;
  const seed = randomBytes(16).toString("hex");
  await sql(
    `insert into duels (id, status, stake_lamports, seed, creator_key, creator_wallet, game_type)
     values ($1, 'practice', 0, $2, $3, $4, $5)`,
    [id, seed, user.userKey, user.wallet, gameType],
  );
  return getDuel(id);
}

export function readGameType(value: unknown): GameType | null {
  return parseGameType(value);
}

export { rankedEntry as rankedEntryAmount };
