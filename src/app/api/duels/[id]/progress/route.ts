import { duelCard, updateProgress } from "@/lib/duels";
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
  const body = (await request.json().catch(() => ({}))) as { hits?: number };
  const result = await updateProgress(id, session, Number(body.hits ?? 0));
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null });
}
