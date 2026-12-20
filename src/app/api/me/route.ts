import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { TOKEN_NAME, TOKEN_SYMBOL } from "@/lib/cherry";
import { rankedEntryDefault, rankedEntryMax, rankedEntryMin, rhiveMint } from "@/lib/rhive";
import { rhiveDecimals } from "@/lib/solana-server";
import { treasuryAddress } from "@/lib/solana-server";
import { isTelegramUser, telegramStakeBounds } from "@/lib/stake";
import { telegramGroupUrl } from "@/lib/telegram-bot";
import { tonTreasuryConfigured } from "@/lib/ton-server";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const telegram = isTelegramUser(session.userKey);
  const ton = telegramStakeBounds("ton");
  return Response.json({
    user: {
      userKey: session.userKey,
      displayName: session.displayName,
      handle: session.handle,
      avatarUrl: session.avatarUrl,
      wallet: session.wallet,
      paymentWallet: session.paymentWallet,
      wins: session.wins,
      losses: session.losses,
      bestMs: session.bestMs,
      guest: session.guest,
      telegram,
    },
    paidDuelsOpen: (telegram ? tonTreasuryConfigured() : Boolean(treasuryAddress())) && !session.guest,
    treasury: telegram ? null : treasuryAddress(),
    groupUrl: telegram ? telegramGroupUrl() : null,
    ranked: telegram
      ? { defaultEntry: ton.fallback, minEntry: ton.min, maxEntry: ton.max }
      : {
          defaultEntry: rankedEntryDefault(),
          minEntry: rankedEntryMin(),
          maxEntry: rankedEntryMax(),
        },
    token: telegram
      ? { symbol: "TON", name: "TON", mint: "TON", decimals: 9 }
      : {
          symbol: TOKEN_SYMBOL,
          name: TOKEN_NAME,
          mint: rhiveMint(),
          decimals: await rhiveDecimals(),
        },
  });
}
