import { duelCard, expireStaleDuels, finishIfReady, getDuel, settle } from "@/lib/duels";
import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";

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
  if (duel.status === "live" && duel.creator_ms !== null && duel.opponent_ms !== null) {
    await finishIfReady(id);
    duel = await getDuel(id);
  } else if (duel.status === "payout_pending" || duel.status === "settling" || duel.status === "paying") {
    await settle(id);
    duel = await getDuel(id);
  }
  if (!duel) return Response.json({ error: "Duel not found" }, { status: 404 });
  return Response.json({ duel: await duelCard(duel, session.userKey) });
}
