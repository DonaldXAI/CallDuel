import { scoreRun, type Tap } from "@/lib/game";
import { duelCard, getDuel, serverElapsedMs, submitScore } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  const duel = await getDuel(id);
  if (!duel) return Response.json({ error: "Duel not found" }, { status: 404 });
  if (duel.creator_key !== session.userKey && duel.opponent_key !== session.userKey) {
    return Response.json({ error: "You are not in this duel." }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { taps?: Tap[] };
  const elapsed = serverElapsedMs(duel, session.userKey);
  if (elapsed === null) return Response.json({ error: "Start the run before submitting." }, { status: 409 });
  const scored = scoreRun(duel.seed, body.taps ?? [], elapsed);
  if (!scored.ok) return Response.json({ error: scored.error }, { status: 400 });
  const result = await submitScore(id, session, scored.ms);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null, ms: scored.ms });
}
