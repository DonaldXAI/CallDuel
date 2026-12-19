import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { createSession } from "@/lib/session";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;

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
