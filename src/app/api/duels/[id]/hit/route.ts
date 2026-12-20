import { duelCard, recordHit } from "@/lib/duels";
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
  if (!(await takeLimit(`hit:${session.userKey}:${id}`, 180, 3 * 60 * 1000))) {
    return Response.json({ error: "Too many taps for this run." }, { status: 429 });
  }
  const body = (await request.json().catch(() => ({}))) as { x?: number; y?: number };
  const result = await recordHit(id, session, Number(body.x), Number(body.y));
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({
    ...result,
    duel: "duel" in result && result.duel ? await duelCard(result.duel, session.userKey) : null,
  });
}
