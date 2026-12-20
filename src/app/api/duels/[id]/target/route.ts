import { claimTarget } from "@/lib/duels";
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
  if (!(await takeLimit(`target:${session.userKey}:${id}`, 180, 3 * 60 * 1000))) {
    return Response.json({ error: "Too many target requests for this run." }, { status: 429 });
  }
  const result = await claimTarget(id, session);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({
    waitMs: "waitMs" in result ? result.waitMs : 0,
    hits: "hits" in result ? result.hits : 0,
    mask: "mask" in result ? result.mask : 0,
    targets: "targets" in result ? result.targets : null,
  });
}
