export const TELEGRAM_BOT = "CallDuelBot";
export const TELEGRAM_APP = "CallDuel";
export const TELEGRAM_APP_URL = `https://t.me/${TELEGRAM_BOT}/${TELEGRAM_APP}`;

export function telegramDuelLink(duelId: string): string {
  return `${TELEGRAM_APP_URL}?startapp=${encodeURIComponent(duelId)}`;
}
