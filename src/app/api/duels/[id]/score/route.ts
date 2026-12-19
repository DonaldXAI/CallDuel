import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  return Response.json({ error: "Each target has to be hit on the server. A tap log is not a score." }, { status: 409 });
}
