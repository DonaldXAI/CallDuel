import { createHmac, timingSafeEqual } from "node:crypto";
import { telegramBotToken } from "@/lib/telegram";
import { TELEGRAM_APP_URL } from "@/lib/telegram-app";

const MINI_APP_URL = "https://callduel1.vercel.app";
const WEBHOOK_URL = `${MINI_APP_URL}/api/telegram/webhook`;
const FIND_APP_URL = `${MINI_APP_URL}/?tgWebAppStartParam=find`;
const GROUP_FALLBACK_URL = "https://t.me/CallDuelBot?startgroup=play";

const botCache = globalThis as unknown as { telegramBotReady?: Promise<void> };

type TelegramChat = { id?: number; type?: string };
type TelegramUpdate = {
  message?: { chat?: TelegramChat; text?: string };
  my_chat_member?: { chat?: TelegramChat; new_chat_member?: { status?: string } };
};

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

export function telegramGroupUrl(): string {
  return process.env.TELEGRAM_GROUP_URL?.trim() || GROUP_FALLBACK_URL;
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
  return response.json().catch(() => null) as Promise<{ ok?: boolean; result?: { url?: string } } | null>;
}

async function registerTelegramBot() {
  const token = telegramBotToken();
  const webhook = await telegramApi("setWebhook", {
    url: WEBHOOK_URL,
    secret_token: telegramWebhookSecret(token),
    allowed_updates: ["message", "my_chat_member"],
    drop_pending_updates: false,
  });
  if (!webhook?.ok) throw new Error("Telegram webhook was not accepted.");
  const menu = await telegramApi("setChatMenuButton", {
    menu_button: {
      type: "web_app",
      text: "Start",
      web_app: { url: MINI_APP_URL },
    },
  });
  if (!menu?.ok) throw new Error("Telegram menu button was not accepted.");
  await telegramApi("setMyCommands", {
    commands: [
      { command: "start", description: "Open CallDuel" },
      { command: "find", description: "Find players" },
      { command: "group", description: "Join the CallDuel group" },
    ],
  });
}

export async function ensureTelegramBot() {
  const token = telegramBotToken();
  if (!token || token === "local-test-token") return;
  botCache.telegramBotReady ??= registerTelegramBot().catch((error) => {
    botCache.telegramBotReady = undefined;
    throw error;
  });
  try {
    await botCache.telegramBotReady;
  } catch {
    // The next Mini App visit retries registration.
  }
}

function startParam(text: string): string | null {
  const payload = text.trim().split(/\s+/)[1] ?? "";
  return /^duel_[a-z0-9]{8,32}$/i.test(payload) ? payload : null;
}

function commandName(text: string): string {
  const head = text.trim().split(/\s+/)[0] ?? "";
  return head.replace(/@\w+$/, "").toLowerCase();
}

function privateKeyboard(appUrl: string) {
  return {
    inline_keyboard: [
      [{ text: "Start", web_app: { url: appUrl } }],
      [
        { text: "Find players", web_app: { url: FIND_APP_URL } },
        { text: "Join group", url: telegramGroupUrl() },
      ],
    ],
  };
}

function groupKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "Start", url: TELEGRAM_APP_URL }],
      [
        { text: "Find players", url: `${TELEGRAM_APP_URL}?startapp=find` },
        { text: "Join group", url: telegramGroupUrl() },
      ],
    ],
  };
}

async function sendBotMenu(chatId: number, privateChat: boolean, appUrl = MINI_APP_URL) {
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text: privateChat
      ? "CallDuel is ready. Tap Start to open your own game, find players, or join the group."
      : "CallDuel is ready in this group. Tap Start to play, find players, or join the group.",
    reply_markup: privateChat ? privateKeyboard(appUrl) : groupKeyboard(),
  });
}

export async function handleTelegramUpdate(update: TelegramUpdate) {
  const joined = update.my_chat_member;
  const joinedStatus = joined?.new_chat_member?.status;
  if (joined?.chat?.id && (joinedStatus === "member" || joinedStatus === "administrator")) {
    await sendBotMenu(joined.chat.id, joined.chat.type === "private");
    return;
  }

  const chatId = update.message?.chat?.id;
  const text = update.message?.text?.trim() ?? "";
  if (!chatId || !text) return;
  const privateChat = update.message?.chat?.type === "private" || !update.message?.chat?.type;
  const command = commandName(text);
  const wantsMenu = command === "/start" || command === "/find" || command === "/group" || text === "Find players" || text === "Join group" || text === "Start";
  if (!wantsMenu && !privateChat) return;
  if (!wantsMenu && privateChat && text.startsWith("/")) return;

  if (command === "/group" || text === "Join group") {
    await telegramApi("sendMessage", {
      chat_id: chatId,
      text: "Join the CallDuel group to meet other players.",
      reply_markup: { inline_keyboard: [[{ text: "Join group", url: telegramGroupUrl() }]] },
    });
    return;
  }

  const param = command === "/start" ? startParam(text) : null;
  const appUrl = param ? `${MINI_APP_URL}/?tgWebAppStartParam=${encodeURIComponent(param)}` : command === "/find" || text === "Find players" ? FIND_APP_URL : MINI_APP_URL;
  await sendBotMenu(chatId, privateChat, appUrl);
}

export function telegramBotLink() {
  return TELEGRAM_APP_URL;
}
