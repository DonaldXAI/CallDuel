import { listWaitingPlayers } from "@/lib/duels";
import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { gameMeta } from "@/lib/games";
import { parseStakeAsset } from "@/lib/stake";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const rows = await listWaitingPlayers(session.userKey);
  return Response.json({
    players: rows.map((row) => ({
      duelId: row.duel_id,
      displayName: row.display_name,
      handle: row.handle,
      avatarUrl: row.avatar_url,
      gameLabel: gameMeta(row.game_type).shortLabel,
      entryAmount: Number(row.entry_amount_rhive) || 0,
      stakeAsset: parseStakeAsset(row.stake_asset) ?? "rhive",
      ranked: Number(row.entry_amount_rhive) > 0,
      expiresAt: row.expires_at,
    })),
  });
}
