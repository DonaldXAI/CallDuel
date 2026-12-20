import { createHmac, timingSafeEqual } from "node:crypto";
import { telegramBotToken } from "@/lib/telegram";
import { TELEGRAM_APP_URL } from "@/lib/telegram-app";

const MINI_APP_URL = "https://callduel1.vercel.app";
const WEBHOOK_URL = `${MINI_APP_URL}/api/telegram/webhook`;

const botCache = globalThis as unknown as { telegramBotReady?: Promise<void> };

export function telegramWebhookSecret(token = telegramBotToken()): string {
  return createHmac("sha256", token).update("callduel-telegram-webhook").digest("hex");
}

export function telegramWebhookSecretValid(header: string | null): boolean {
  const token = telegramBotToken();
  if (!token || !header) return false;
  const expected = Buffer.from(telegramWebhookSecret(token));
  const received = Buffer.from(header);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

async function telegramApi(method: string, body: Record<string, unknown>) {
  const token = telegramBotToken();
  if (!token) return null;
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  return response.json().catch(() => null);
}

export async function ensureTelegramBot() {
  const token = telegramBotToken();
  if (!token || token === "local-test-token") return;
  botCache.telegramBotReady ??= (async () => {
    await telegramApi("setWebhook", {
      url: WEBHOOK_URL,
      secret_token: telegramWebhookSecret(token),
      allowed_updates: ["message"],
    });
    await telegramApi("setChatMenuButton", {
      menu_button: {
        type: "web_app",
        text: "Start",
        web_app: { url: MINI_APP_URL },
      },
    });
  })().catch(() => {
    botCache.telegramBotReady = undefined;
  });
  await botCache.telegramBotReady;
}

function startParam(text: string): string | null {
  const payload = text.trim().split(/\s+/)[1] ?? "";
  return /^duel_[a-z0-9]{8,32}$/i.test(payload) ? payload : null;
}

export async function handleTelegramUpdate(update: {
  message?: { chat?: { id?: number }; text?: string };
}) {
  const chatId = update.message?.chat?.id;
  const text = update.message?.text ?? "";
  if (!chatId || !/^\/start(?:@\w+)?(?:\s|$)/.test(text.trim())) return;
  const param = startParam(text.replace(/^\/start(?:@\w+)?/, "/start"));
  const appUrl = param ? `${MINI_APP_URL}/?tgWebAppStartParam=${encodeURIComponent(param)}` : MINI_APP_URL;
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text: "CallDuel is ready. Tap Start to open your own game.",
    reply_markup: {
      inline_keyboard: [[{ text: "Start", web_app: { url: appUrl } }]],
    },
  });
}

export function telegramBotLink() {
  return TELEGRAM_APP_URL;
}
