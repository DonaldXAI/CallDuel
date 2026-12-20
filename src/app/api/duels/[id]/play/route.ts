import { playArcade } from "@/lib/arcade";
import { duelCard, getDuel } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { takeLimit } from "@/lib/limits";
import { readSession } from "@/lib/session";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  if (!(await takeLimit(`play:${session.userKey}:${id}`, 200, 3 * 60 * 1000))) {
    return Response.json({ error: "Too many plays for this run." }, { status: 429 });
  }
  const body = (await request.json().catch(() => ({}))) as { action?: string; value?: number };
  const result = await playArcade(id, session, body);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  const duel = "duel" in result && result.duel ? result.duel : await getDuel(id);
  return Response.json({
    ...result,
    duel: duel ? await duelCard(duel, session.userKey) : null,
  });
}
