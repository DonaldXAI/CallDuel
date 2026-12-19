import { blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { STAKE_LAMPORTS } from "@/lib/cherry";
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
    },
    paidDuelsOpen: Boolean(treasuryAddress()) && !session.guest,
    stakeLamports: STAKE_LAMPORTS,
    treasury: treasuryAddress(),
  });
}
