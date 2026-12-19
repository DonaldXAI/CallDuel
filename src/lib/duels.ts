import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { COMMISSION_BPS, OPEN_DUEL_MS, TARGET_COUNT } from "@/lib/cherry";
import { sendRhiveFromTreasury, treasuryAddress } from "@/lib/solana-server";
import type { SessionUser } from "@/lib/session";

export type DuelRow = {
  id: string;
  status: string;
  stake_lamports: string | number;
  entry_amount_rhive: string | number;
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

export function duelKind(row: DuelRow): "practice" | "free" | "ranked" {
  if (row.status === "practice" || row.id.startsWith("p")) return "practice";
  return rankedEntry(row) > 0 || Number(row.stake_lamports) > 0 ? "ranked" : "free";
}

export function publicDuel(row: DuelRow, viewer: string) {
  const stake = rankedEntry(row);
  const pot = stake * 2;
  const commission = Math.round(pot * COMMISSION_BPS) / 10_000;
  const participant = row.creator_key === viewer || row.opponent_key === viewer;
  return {
    id: row.id,
    status: row.status,
    kind: duelKind(row),
    stakeLamports: Number(row.stake_lamports),
    entryAmountRhive: stake,
    potRhive: pot,
    commissionRhive: commission,
    winnerRhive: pot - commission,
    seed: participant ? row.seed : null,
    creatorKey: row.creator_key,
    opponentKey: row.opponent_key,
    creatorMs: row.creator_ms,
    opponentMs: row.opponent_ms,
    creatorHits: row.creator_hits,
    opponentHits: row.opponent_hits,
    winnerKey: row.winner_key,
    youAreCreator: row.creator_key === viewer,
    yourMs: row.creator_key === viewer ? row.creator_ms : row.opponent_key === viewer ? row.opponent_ms : null,
    theirMs: row.creator_key === viewer ? row.opponent_ms : row.opponent_key === viewer ? row.creator_ms : null,
    yourHits: row.creator_key === viewer ? row.creator_hits : row.opponent_key === viewer ? row.opponent_hits : null,
    theirHits: row.creator_key === viewer ? row.opponent_hits : row.opponent_key === viewer ? row.creator_hits : null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    durationLabel: `${TARGET_COUNT} targets`,
    tie: row.status === "done" && row.opponent_key !== null && row.winner_key === null && row.creator_ms !== null,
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

export async function duelCard(row: DuelRow, viewer: string | null) {
  const base = publicDuel(row, viewer ?? "");
  return {
    ...base,
    creator: await playerCard(row.creator_key),
    opponent: await playerCard(row.opponent_key),
  };
}

export async function getDuel(id: string): Promise<DuelRow | null> {
  const rows = await sql<DuelRow>("select * from duels where id = $1", [id]);
  return rows[0] ?? null;
}

export async function expireStaleDuels() {
  const stale = await sql<DuelRow>(
    `select * from duels
      where status = 'open' and expires_at is not null and expires_at < now()`,
  );
  for (const duel of stale) {
    const stake = rankedEntry(duel);
    if (stake > 0 && duel.creator_sig && duel.creator_wallet && treasuryAddress()) {
      try {
        const sig = await sendRhiveFromTreasury(duel.creator_wallet, stake);
        await sql(
          `update duels set status = 'expired', refund_sig = $2, updated_at = now()
            where id = $1 and status = 'open'`,
          [duel.id, sig],
        );
      } catch {
        await sql(
          `update duels set status = 'refund_pending', updated_at = now()
            where id = $1 and status = 'open'`,
          [duel.id],
        );
      }
    } else {
      await sql(
        `update duels set status = 'expired', updated_at = now()
          where id = $1 and status = 'open'`,
        [duel.id],
      );
    }
  }

  const pending = await sql<DuelRow>(`select * from duels where status = 'refund_pending'`);
  for (const duel of pending) {
    const stake = rankedEntry(duel);
    if (stake > 0 && duel.creator_wallet && treasuryAddress()) {
      try {
        const sig = await sendRhiveFromTreasury(duel.creator_wallet, stake);
        await sql(
          `update duels set status = 'expired', refund_sig = $2, updated_at = now() where id = $1 and status = 'refund_pending'`,
          [duel.id, sig],
        );
      } catch {
        // Leave it pending for the next read.
      }
    }
  }
}

export async function listOpenDuels(viewer: string) {
  await expireStaleDuels();
  return sql<DuelRow>(
    `select * from duels
      where status = 'open' and creator_key <> $1
      order by created_at desc
      limit 20`,
    [viewer],
  );
}

export async function listMine(viewer: string) {
  return sql<DuelRow>(
    `select * from duels
      where creator_key = $1 or opponent_key = $1
      order by created_at desc
      limit 12`,
    [viewer],
  );
}

export async function createDuel(user: SessionUser, entryAmountRhive: number) {
  const id = randomBytes(8).toString("hex");
  const seed = randomBytes(16).toString("hex");
  const paid = entryAmountRhive > 0;
  const expires = new Date(Date.now() + OPEN_DUEL_MS);
  await sql(
    `insert into duels (id, status, stake_lamports, entry_amount_rhive, seed, creator_key, creator_wallet, expires_at)
     values ($1, $2, 0, $3, $4, $5, $6, $7)`,
    [id, paid ? "awaiting_payment" : "open", entryAmountRhive, seed, user.userKey, user.paymentWallet ?? user.wallet, expires],
  );
  return getDuel(id);
}

export async function markCreatorPaid(id: string, signature: string) {
  await sql(
    `update duels set status = 'open', creator_sig = $2, updated_at = now()
      where id = $1 and status = 'awaiting_payment'`,
    [id, signature],
  );
}

export async function joinDuel(id: string, user: SessionUser, signature: string | null) {
  await expireStaleDuels();
  const duel = await getDuel(id);
  if (!duel || duel.status !== "open") return { error: "That duel is no longer open." };
  if (duel.creator_key === user.userKey) return { error: "You cannot join your own duel." };
  const stake = rankedEntry(duel);
  if (stake > 0 && !signature) return { error: "This duel needs an entry payment." };
  const updated = await sql<DuelRow>(
    `update duels
        set status = 'live', opponent_key = $2, opponent_wallet = $3, opponent_sig = $4, updated_at = now()
      where id = $1 and status = 'open'
      returning *`,
    [id, user.userKey, user.paymentWallet ?? user.wallet, signature],
  );
  if (!updated[0]) return { error: "Someone else joined this duel first." };
  return { duel: updated[0] };
}

export async function updateProgress(id: string, user: SessionUser, hits: number) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  if (duel.status !== "live" && duel.status !== "practice") return { error: "This duel is not in play." };
  const clamped = Math.max(0, Math.min(TARGET_COUNT, Math.floor(hits)));
  if (duel.creator_key === user.userKey) {
    await sql(`update duels set creator_hits = $2, updated_at = now() where id = $1`, [id, clamped]);
  } else if (duel.opponent_key === user.userKey) {
    await sql(`update duels set opponent_hits = $2, updated_at = now() where id = $1`, [id, clamped]);
  } else {
    return { error: "You are not in this duel." };
  }
  return { duel: await getDuel(id) };
}

async function recordResult(userKey: string, won: boolean, ms: number) {
  await sql(
    `update users
        set wins = wins + $2,
            losses = losses + $3,
            best_ms = case when best_ms is null or $4 < best_ms then $4 else best_ms end,
            updated_at = now()
      where user_key = $1`,
    [userKey, won ? 1 : 0, won ? 0 : 1, ms],
  );
}

export async function submitScore(id: string, user: SessionUser, ms: number) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  const isCreator = duel.creator_key === user.userKey;
  const isOpponent = duel.opponent_key === user.userKey;
  if (!isCreator && !isOpponent) return { error: "You are not in this duel." };

  if (duel.status === "practice") {
    if (duel.creator_ms !== null) return { error: "This run is already scored." };
    await sql(
      `update duels set creator_ms = $2, creator_hits = $3, status = 'done', updated_at = now() where id = $1`,
      [id, ms, TARGET_COUNT],
    );
    await sql(
      `update users set best_ms = case when best_ms is null or $2 < best_ms then $2 else best_ms end, updated_at = now() where user_key = $1`,
      [user.userKey, ms],
    );
    return { duel: await getDuel(id) };
  }

  if (duel.status !== "live") return { error: "This duel is not in play." };
  if (isCreator && duel.creator_ms !== null) return { error: "You already submitted this run." };
  if (isOpponent && duel.opponent_ms !== null) return { error: "You already submitted this run." };

  if (isCreator) {
    await sql(`update duels set creator_ms = $2, creator_hits = $3, updated_at = now() where id = $1`, [id, ms, TARGET_COUNT]);
  } else {
    await sql(`update duels set opponent_ms = $2, opponent_hits = $3, updated_at = now() where id = $1`, [id, ms, TARGET_COUNT]);
  }

  const updated = await getDuel(id);
  if (!updated || updated.creator_ms === null || updated.opponent_ms === null) {
    return { duel: updated };
  }

  let winner: string | null = null;
  if (updated.creator_ms < updated.opponent_ms) winner = updated.creator_key;
  else if (updated.opponent_ms < updated.creator_ms) winner = updated.opponent_key;

  await sql(`update duels set status = 'settling', winner_key = $2, updated_at = now() where id = $1`, [id, winner]);

  if (winner && updated.opponent_key) {
    const loser = winner === updated.creator_key ? updated.opponent_key : updated.creator_key;
    await recordResult(winner, true, winner === updated.creator_key ? updated.creator_ms : updated.opponent_ms);
    await recordResult(loser, false, loser === updated.creator_key ? updated.creator_ms : updated.opponent_ms);
  } else if (updated.opponent_key) {
    await sql(
      `update users set best_ms = case when best_ms is null or $2 < best_ms then $2 else best_ms end, updated_at = now() where user_key = $1`,
      [updated.creator_key, updated.creator_ms],
    );
    await sql(
      `update users set best_ms = case when best_ms is null or $2 < best_ms then $2 else best_ms end, updated_at = now() where user_key = $1`,
      [updated.opponent_key, updated.opponent_ms],
    );
  }

  await settle(id);
  return { duel: await getDuel(id) };
}

export async function settle(id: string) {
  const duel = await getDuel(id);
  if (!duel || (duel.status !== "settling" && duel.status !== "payout_pending")) return;
  const stake = rankedEntry(duel);
  if (stake <= 0) {
    await sql(`update duels set status = 'done', updated_at = now() where id = $1`, [id]);
    return;
  }
  const pot = stake * 2;
  const commission = Math.round(pot * COMMISSION_BPS) / 10_000;
  try {
    if (!duel.winner_key) {
      if (duel.creator_wallet) await sendRhiveFromTreasury(duel.creator_wallet, stake);
      if (duel.opponent_wallet) await sendRhiveFromTreasury(duel.opponent_wallet, stake);
      await sql(`update duels set status = 'done', updated_at = now() where id = $1`, [id]);
      return;
    }
    const winnerWallet = duel.winner_key === duel.creator_key ? duel.creator_wallet : duel.opponent_wallet;
    if (!winnerWallet) throw new Error("Winner wallet missing");
    const sig = await sendRhiveFromTreasury(winnerWallet, pot - commission);
    await sql(`update duels set status = 'done', payout_sig = $2, updated_at = now() where id = $1`, [id, sig]);
  } catch {
    await sql(`update duels set status = 'payout_pending', updated_at = now() where id = $1`, [id]);
  }
}

export async function cancelOpen(id: string, user: SessionUser) {
  const duel = await getDuel(id);
  if (!duel || duel.creator_key !== user.userKey) return { error: "Only the creator can cancel." };
  if (duel.status !== "open" && duel.status !== "awaiting_payment") return { error: "This duel can no longer be cancelled." };
  const stake = rankedEntry(duel);
  if (stake > 0 && duel.creator_sig && duel.creator_wallet && treasuryAddress()) {
    try {
      const sig = await sendRhiveFromTreasury(duel.creator_wallet, stake);
      await sql(
        `update duels set status = 'cancelled', refund_sig = $2, updated_at = now() where id = $1`,
        [id, sig],
      );
    } catch {
      return { error: "The refund could not be sent. Try again shortly." };
    }
  } else {
    await sql(`update duels set status = 'cancelled', updated_at = now() where id = $1`, [id]);
  }
  return { duel: await getDuel(id) };
}

export async function createPractice(user: SessionUser) {
  const id = `p${randomBytes(7).toString("hex")}`;
  const seed = randomBytes(16).toString("hex");
  await sql(
    `insert into duels (id, status, stake_lamports, seed, creator_key, creator_wallet)
     values ($1, 'practice', 0, $2, $3, $4)`,
    [id, seed, user.userKey, user.wallet],
  );
  return getDuel(id);
}

export { rankedEntry as rankedEntryAmount };
