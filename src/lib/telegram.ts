import { createHmac, timingSafeEqual } from "node:crypto";

export type TelegramProfile = {
  id: number;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
};

export function telegramBotToken(): string {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
}

export function verifyTelegramInitData(initData: string, botToken: string, now = Date.now()): TelegramProfile | null {
  if (!botToken || !initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash") ?? "";
  if (!/^[0-9a-f]{64}$/i.test(hash)) return null;

  const pairs: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key !== "hash") pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
  const left = Buffer.from(expected, "hex");
  const right = Buffer.from(hash, "hex");
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate)) return null;
  const ageSeconds = now / 1000 - authDate;
  if (ageSeconds < -60 || ageSeconds > 86_400) return null;

  try {
    const user = JSON.parse(params.get("user") ?? "") as {
      id?: unknown;
      first_name?: unknown;
      last_name?: unknown;
      username?: unknown;
      photo_url?: unknown;
    };
    if (!user || typeof user.id !== "number" || !Number.isSafeInteger(user.id) || user.id <= 0) return null;
    const first = typeof user.first_name === "string" ? user.first_name.trim() : "";
    const last = typeof user.last_name === "string" ? user.last_name.trim() : "";
    const displayName = (`${first} ${last}`.trim() || "Player").slice(0, 64);
    const handle = typeof user.username === "string" && user.username.trim() ? user.username.trim().slice(0, 32) : null;
    const avatarUrl = typeof user.photo_url === "string" && user.photo_url.startsWith("https://") ? user.photo_url : null;
    return { id: user.id, displayName, handle, avatarUrl };
  } catch {
    return null;
  }
}

