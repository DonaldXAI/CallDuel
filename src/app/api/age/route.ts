import { sql } from "@/lib/db";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { ageAttested, readSession } from "@/lib/session";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (session.guest) return Response.json({ error: "Open CallDuel in Telegram or Cherry to play ranked." }, { status: 403 });
  const body = (await request.json().catch(() => ({}))) as { confirmed?: boolean };
  if (!body.confirmed) return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
  await sql(`update users set age_attested_at = now(), updated_at = now() where user_key = $1`, [session.userKey]);
  return Response.json({ ok: true, attested: true });
}

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  return Response.json({ attested: ageAttested(session) });
}
