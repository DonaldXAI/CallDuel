import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { TOKEN_NAME, TOKEN_SYMBOL } from "@/lib/cherry";
import { rankedEntryDefault, rankedEntryMax, rankedEntryMin, rhiveMint } from "@/lib/rhive";
import { rhiveDecimals } from "@/lib/solana-server";
import { treasuryAddress } from "@/lib/solana-server";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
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
      telegram: session.userKey.startsWith("tg:"),
    },
    paidDuelsOpen: Boolean(treasuryAddress()) && !session.guest,
    treasury: treasuryAddress(),
    ranked: {
      defaultEntry: rankedEntryDefault(),
      minEntry: rankedEntryMin(),
      maxEntry: rankedEntryMax(),
    },
    token: {
      symbol: TOKEN_SYMBOL,
      name: TOKEN_NAME,
      mint: rhiveMint(),
      decimals: await rhiveDecimals(),
    },
  });
}
