import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { takeLimit } from "@/lib/limits";
import { createSession } from "@/lib/session";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  if (!(await takeLimit(`guest:${requestAddress(request)}`, 12, 60 * 60 * 1000))) {
    return Response.json({ error: "Too many guest sessions from this network. Try again later." }, { status: 429 });
  }

  const userKey = `guest:${randomBytes(8).toString("hex")}`;
  const displayName = "Guest";
  await sql(
    `insert into users (user_key, display_name) values ($1, $2)`,
    [userKey, displayName],
  );
  const session = await createSession({
    userKey,
    wallet: null,
    paymentWallet: null,
    launchToken: null,
    launchExpiresAt: null,
  });
  return Response.json({
    session,
    user: { userKey, displayName, handle: null, avatarUrl: null, wallet: null, paymentWallet: null },
  });
}
