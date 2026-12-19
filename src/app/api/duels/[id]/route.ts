import { cancelOpen, getDuel, publicDuel, settle } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  const duel = await getDuel(id);
  if (!duel) return Response.json({ error: "Duel not found" }, { status: 404 });
  if (duel.creator_key !== session.userKey && duel.opponent_key !== session.userKey) {
    return Response.json({ error: "Duel not found" }, { status: 404 });
  }
  if (duel.status === "payout_pending") await settle(id);
  const fresh = await getDuel(id);
  return Response.json({ duel: fresh ? publicDuel(fresh, session.userKey) : null });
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
  return Response.json({ duel: result.duel ? publicDuel(result.duel, session.userKey) : null });
}
