import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { takeLimit } from "@/lib/limits";
import { attachTelegramWallet, readSession, walletChallenge, walletChallengeValid, walletSignatureValid } from "@/lib/session";
import { isTelegramUser } from "@/lib/stake";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (!isTelegramUser(session.userKey)) {
    return Response.json({ error: "Wallet connect is only for Telegram sign-in." }, { status: 403 });
  }
  return Response.json({ message: await walletChallenge(session.userKey) });
}

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (!isTelegramUser(session.userKey)) {
    return Response.json({ error: "Wallet connect is only for Telegram sign-in." }, { status: 403 });
  }
  if (!(await takeLimit(`telegram-wallet:${session.userKey}`, 20, 60 * 60 * 1000))) {
    return Response.json({ error: "Too many wallet connections. Try again later." }, { status: 429 });
  }
  const body = (await request.json().catch(() => ({}))) as { wallet?: string; message?: string; signature?: string };
  const wallet = typeof body.wallet === "string" ? body.wallet.trim() : "";
  const message = typeof body.message === "string" ? body.message : "";
  const signature = typeof body.signature === "string" ? body.signature : "";
  if (!wallet || !message || !signature) {
    return Response.json({ error: "Connect a Solana wallet and sign the CallDuel message." }, { status: 400 });
  }
  if (!(await walletChallengeValid(session.userKey, message)) || !walletSignatureValid(wallet, message, signature)) {
    return Response.json({ error: "That wallet signature was rejected." }, { status: 401 });
  }
  if (!(await attachTelegramWallet(request, wallet))) {
    return Response.json({ error: "Could not attach that wallet." }, { status: 409 });
  }
  return Response.json({ wallet, paymentWallet: wallet });
}
