import { blockedCountryResponse } from "@/lib/http";
import { takeLimit } from "@/lib/limits";
import { readSession } from "@/lib/session";
import { walletRhiveBalance } from "@/lib/solana-server";
import { rpcFailureMessage } from "@/lib/solana-rpc";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const wallet = session.paymentWallet ?? session.wallet;
  if (session.guest || !wallet) {
    return Response.json({ error: "Paid duels open inside Cherry, with your wallet already connected." }, { status: 403 });
  }
  if (!(await takeLimit(`wallet-balance:${session.userKey}`, 40, 10 * 60 * 1000))) {
    return Response.json({ error: "Too many balance checks. Try again shortly." }, { status: 429 });
  }
  try {
    const balance = await walletRhiveBalance(wallet);
    return Response.json(balance);
  } catch {
    return Response.json({ error: rpcFailureMessage() }, { status: 503 });
  }
}
