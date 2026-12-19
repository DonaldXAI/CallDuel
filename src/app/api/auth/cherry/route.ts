import { verifyLaunchToken } from "@cherrydotfun/miniapp-sdk";
import { APP_ID } from "@/lib/cherry";
import { sql } from "@/lib/db";
import { assertSameOriginWrite, bearer, blockedCountryResponse } from "@/lib/http";
import { createSession } from "@/lib/session";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;

  const token = bearer(request);
  if (!token) return Response.json({ error: "Missing launch token" }, { status: 401 });

  let claims;
  try {
    claims = await verifyLaunchToken(token, { appId: APP_ID, requireAudience: true });
  } catch {
    return Response.json({ error: "Launch token rejected" }, { status: 401 });
  }

  const userKey = claims.cherry_id ?? claims.sub;
  if (!userKey || !claims.sub) {
    return Response.json({ error: "Launch token rejected" }, { status: 401 });
  }

  let displayName = claims.user?.display_name || "Player";
  let handle: string | null = null;
  let avatarUrl = claims.user?.avatar_url || null;
  try {
    const profileResponse = await fetch("https://chat.cherry.fun/api/miniapp/me", {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
    });
    if (profileResponse.ok) {
      const profile = (await profileResponse.json()) as {
        displayName?: string;
        handle?: string | null;
        avatarUrl?: string | null;
      };
      if (profile.displayName) displayName = profile.displayName;
      handle = profile.handle ?? null;
      if (profile.avatarUrl) avatarUrl = profile.avatarUrl;
    }
  } catch {
    // The verified token is enough to sign in; the profile is display data.
  }

  await sql(
    `insert into users (user_key, cherry_id, display_name, handle, avatar_url, wallet)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (user_key) do update set
       cherry_id = excluded.cherry_id,
       display_name = excluded.display_name,
       handle = excluded.handle,
       avatar_url = excluded.avatar_url,
       wallet = excluded.wallet,
       updated_at = now()`,
    [userKey, claims.cherry_id ?? null, displayName, handle, avatarUrl, claims.sub],
  );

  const session = await createSession({
    userKey,
    wallet: claims.sub,
    paymentWallet: claims.payment_wallet ?? claims.sub,
    launchToken: token,
    launchExpiresAt: new Date(claims.exp * 1000),
  });

  return Response.json({
    session,
    user: {
      userKey,
      displayName,
      handle,
      avatarUrl,
      wallet: claims.sub,
      paymentWallet: claims.payment_wallet ?? claims.sub,
    },
  });
}
