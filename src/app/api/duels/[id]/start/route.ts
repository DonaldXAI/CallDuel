import { startArcade } from "@/lib/arcade";
import { duelCard, getDuel } from "@/lib/duels";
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
  const result = await startArcade(id, session);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  const duel = await getDuel(id);
  return Response.json({
    startedAt: "startedAt" in result ? result.startedAt : null,
    hits: "hits" in result ? result.hits : 0,
    waitMs: "waitMs" in result ? result.waitMs : 0,
    target: null,
    play: "play" in result ? result.play : null,
    duel: duel ? await duelCard(duel, session.userKey) : null,
  });
}
