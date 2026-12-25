import { duelCard, duelStakeAsset, rankedEntry, reserveRankedDuel } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { quoteRankedEntry } from "@/lib/ranked-pay";
import { ageAttested, readSession } from "@/lib/session";
import { isTelegramUser } from "@/lib/stake";
import { telegramDepositQuote } from "@/lib/telegram-deposit";
import { tonTreasuryConfigured } from "@/lib/ton-server";
import { treasuryAddress } from "@/lib/solana-server";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (session.guest || (!isTelegramUser(session.userKey) && !session.paymentWallet)) {
    return Response.json({ error: isTelegramUser(session.userKey) ? "Sign in with Telegram to deposit the TON entry." : "Ranked duels need a connected wallet. Open CallDuel in Cherry to pay the entry." }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { ageConfirmed?: boolean };
  if (!body.ageConfirmed || !ageAttested(session)) {
    return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
  }
  if (isTelegramUser(session.userKey) ? !tonTreasuryConfigured() : !treasuryAddress()) {
    return Response.json({ error: "Paid duels are not open yet. Practice and free duels still are." }, { status: 409 });
  }
  const { id } = await context.params;
  const reserved = await reserveRankedDuel(session, id);
  if ("error" in reserved && reserved.error) return Response.json({ error: reserved.error }, { status: 409 });
  const duel = reserved.duel;
  if (!duel) return Response.json({ error: "That ranked duel is no longer waiting." }, { status: 409 });
  const asset = duelStakeAsset(duel);
  if (asset === "ton" || asset === "sol") {
    return Response.json({
      duel: await duelCard(duel, session.userKey),
      payment: await telegramDepositQuote(duel.id, rankedEntry(duel), "opponent", session.userKey),
    });
  }
  const quote = await quoteRankedEntry({
    userKey: session.userKey,
    wallet: session.paymentWallet,
    requestedAsset: asset,
    requestedAmount: rankedEntry(duel),
  });
  if ("error" in quote) return Response.json({ error: quote.error }, { status: quote.status });
  return Response.json({
    duel: await duelCard(duel, session.userKey),
    payment: {
      treasury: treasuryAddress(),
      mint: quote.mint,
      stakeAsset: quote.asset,
      amountRhive: quote.amount,
      decimals: quote.decimals,
      baseUnits: quote.baseUnits,
    },
  });
}
