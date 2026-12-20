import { duelStakeAsset, getDuel, rankedEntry } from "@/lib/duels";
import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { isTelegramUser } from "@/lib/stake";
import { telegramDepositQuote } from "@/lib/telegram-deposit";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (!isTelegramUser(session.userKey)) {
    return Response.json({ error: "Deposit addresses are only for Telegram ranked duels." }, { status: 403 });
  }
  const { id } = await context.params;
  const duel = await getDuel(id);
  const asset = duel ? duelStakeAsset(duel) : null;
  if (!duel || (asset !== "sol" && asset !== "ton") || rankedEntry(duel) <= 0) {
    return Response.json({ error: "This duel has no deposit address." }, { status: 404 });
  }
  const creatorWaiting = duel.creator_key === session.userKey && duel.status === "awaiting_payment" && !duel.creator_sig;
  const reserved = duel.reserved_by === session.userKey && duel.reserved_until && new Date(duel.reserved_until).getTime() > Date.now() && duel.status === "open" && !duel.opponent_sig;
  if (!creatorWaiting && !reserved) {
    return Response.json({ error: "Start or join this duel to get its deposit address." }, { status: 409 });
  }
  const payment = await telegramDepositQuote(duel.id, rankedEntry(duel), creatorWaiting ? "creator" : "opponent", session.userKey);
  if (!payment) return Response.json({ error: "Paid duels are not open yet." }, { status: 409 });
  return Response.json({ payment, kind: creatorWaiting ? "create" : "join" });
}
