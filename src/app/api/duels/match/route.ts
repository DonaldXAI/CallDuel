import { duelCard, duelStakeAsset, rankedEntry, readGameType, reserveRankedMatch } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { quoteRankedEntry } from "@/lib/ranked-pay";
import { ageAttested, hashNetwork, readSession } from "@/lib/session";
import { isTelegramUser, rankedAssetFor } from "@/lib/stake";
import { treasuryAddress } from "@/lib/solana-server";
import { telegramDepositQuote } from "@/lib/telegram-deposit";
import { tonTreasuryConfigured } from "@/lib/ton-server";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (session.guest || (!isTelegramUser(session.userKey) && !session.paymentWallet)) {
    return Response.json({ error: isTelegramUser(session.userKey) ? "Sign in with Telegram to deposit the TON entry." : "Ranked duels need a connected wallet. Open CallDuel in Cherry to pay the entry." }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { ageConfirmed?: boolean; entryAmountRhive?: number; stakeAsset?: string; gameType?: string };
  const gameType = body.gameType === "all" || body.gameType === undefined ? "all" : readGameType(body.gameType);
  if (!gameType) return Response.json({ error: "Choose an open game." }, { status: 400 });
  if (!body.ageConfirmed || !ageAttested(session)) {
    return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
  }
  const asset = rankedAssetFor(session.userKey, body.stakeAsset);
  if (typeof asset !== "string") return Response.json({ error: asset.error }, { status: 403 });
  if (isTelegramUser(session.userKey) ? !tonTreasuryConfigured() : !treasuryAddress()) {
    return Response.json({ error: "Paid duels are not open yet. Practice and free duels still are." }, { status: 409 });
  }
  const quote = await quoteRankedEntry({
    userKey: session.userKey,
    wallet: isTelegramUser(session.userKey) ? null : session.paymentWallet,
    requestedAsset: body.stakeAsset,
    requestedAmount: body.entryAmountRhive,
  });
  if ("error" in quote) return Response.json({ error: quote.error }, { status: quote.status });
  const reserved = await reserveRankedMatch(session, quote.amount, await hashNetwork(requestAddress(request)), gameType, quote.asset);
  if ("error" in reserved && reserved.error) return Response.json({ error: reserved.error }, { status: 409 });
  const duel = reserved.duel;
  if (!duel) return Response.json({ error: "No ranked match is waiting at that entry." }, { status: 409 });
  if (duelStakeAsset(duel) !== quote.asset || rankedEntry(duel) !== quote.amount) {
    return Response.json({ error: "No ranked match is waiting at that entry." }, { status: 409 });
  }
  return Response.json({
    duel: await duelCard(duel, session.userKey),
    payment: quote.asset === "ton" || quote.asset === "sol"
      ? await telegramDepositQuote(duel.id, quote.amount, "opponent", session.userKey)
      : {
          treasury: treasuryAddress(),
          mint: quote.mint,
          stakeAsset: quote.asset,
          amountRhive: quote.amount,
          decimals: quote.decimals,
          baseUnits: quote.baseUnits,
        },
  });
}
