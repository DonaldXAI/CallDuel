import { cancelOpen, duelCard, expireStaleDuels, finishIfReady, getDuel, settle } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { samePlatform } from "@/lib/stake";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  await expireStaleDuels();
  let duel = await getDuel(id);
  if (!duel) return Response.json({ error: "Duel not found" }, { status: 404 });
  if (duel.status === "practice" && duel.creator_key !== session.userKey) {
    return Response.json({ error: "Duel not found" }, { status: 404 });
  }
  const participant = duel.creator_key === session.userKey || duel.opponent_key === session.userKey;
  if (!participant && !samePlatform(duel.creator_key, session.userKey)) {
    return Response.json({ error: "Duel not found" }, { status: 404 });
  }
  if (duel.status === "live" && duel.creator_ms !== null && duel.opponent_ms !== null) await finishIfReady(id);
  else if (duel.status === "payout_pending" || duel.status === "settling" || duel.status === "paying") await settle(id);
  duel = await getDuel(id);
  return Response.json({ duel: duel ? await duelCard(duel, session.userKey) : null });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  const result = await cancelOpen(id, session);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null });
}
