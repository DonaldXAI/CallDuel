import { sql } from "@/lib/db";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { takeLimit } from "@/lib/limits";
import { createSession } from "@/lib/session";
import { telegramBotToken, verifyTelegramInitData } from "@/lib/telegram";

export async function telegramAuthResponse(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  if (!(await takeLimit(`telegram:${requestAddress(request)}`, 30, 60 * 60 * 1000))) {
    return Response.json({ error: "Too many Telegram sign-in attempts. Try again later." }, { status: 429 });
  }

  const token = telegramBotToken();
  if (!token) {
    return Response.json({ error: "Telegram sign-in is not configured yet." }, { status: 503 });
  }

  const raw = await request.text();
  if (raw.length > 9000) return Response.json({ error: "Telegram sign-in was rejected." }, { status: 401 });
  let initData = "";
  try {
    const body = JSON.parse(raw) as { initData?: unknown };
    initData = typeof body.initData === "string" ? body.initData : "";
  } catch {
    initData = "";
  }
  const profile = verifyTelegramInitData(initData, token);
  if (!profile) return Response.json({ error: "Telegram sign-in was rejected." }, { status: 401 });

  const userKey = `tg:${profile.id}`;
  await sql(
    `insert into users (user_key, display_name, handle, avatar_url)
     values ($1, $2, $3, $4)
     on conflict (user_key) do update set
       display_name = excluded.display_name,
       handle = excluded.handle,
       avatar_url = excluded.avatar_url,
       updated_at = now()`,
    [userKey, profile.displayName, profile.handle, profile.avatarUrl],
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
    user: {
      userKey,
      displayName: profile.displayName,
      handle: profile.handle,
      avatarUrl: profile.avatarUrl,
      wallet: null,
      paymentWallet: null,
    },
  });
}
