import { ensureTelegramBot, handleTelegramUpdate, telegramWebhookSecretValid } from "@/lib/telegram-bot";

export async function POST(request: Request) {
  if (!telegramWebhookSecretValid(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return Response.json({ error: "Webhook rejected" }, { status: 401 });
  }
  await ensureTelegramBot();
  const update = await request.json().catch(() => null);
  if (update && typeof update === "object") {
    await handleTelegramUpdate(update as {
      message?: { chat?: { id?: number; type?: string }; text?: string };
      my_chat_member?: { chat?: { id?: number; type?: string }; new_chat_member?: { status?: string } };
    });
  }
  return Response.json({ ok: true });
}
