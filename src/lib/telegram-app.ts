export const TELEGRAM_BOT = "CallDuelBot";
export const TELEGRAM_APP = "CallDuel";
export const TELEGRAM_APP_URL = `https://t.me/${TELEGRAM_BOT}/${TELEGRAM_APP}`;

export function telegramDuelLink(duelId: string): string {
  return `${TELEGRAM_APP_URL}?startapp=${encodeURIComponent(`duel_${duelId}`)}`;
}

export function telegramStartParam(raw: string | null | undefined): string {
  return raw?.trim() ?? "";
}

export function duelIdFromStartParam(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.startsWith("duel_") ? raw.slice("duel_".length) : raw;
  return /^[a-z0-9]{8,32}$/i.test(value) ? value : null;
}
