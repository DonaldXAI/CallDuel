import { blockedCountryResponse } from "@/lib/http";
import { takeLimit } from "@/lib/limits";
import { readSession } from "@/lib/session";
import { walletRhiveBalance } from "@/lib/solana-server";
import { rpcFailureMessage } from "@/lib/solana-rpc";
import { isTelegramUser, parseStakeAsset } from "@/lib/stake";
import { telegramAsset, walletStakeBalance } from "@/lib/stake-server";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const wallet = session.paymentWallet ?? session.wallet;
  if (session.guest || !wallet) {
    const error = isTelegramUser(session.userKey)
      ? "Telegram ranked duels use a TON deposit address."
      : "Paid duels open inside Cherry, with your wallet already connected.";
    return Response.json({ error }, { status: 403 });
  }
  if (!(await takeLimit(`wallet-balance:${session.userKey}`, 40, 10 * 60 * 1000))) {
    return Response.json({ error: "Too many balance checks. Try again shortly." }, { status: 429 });
  }
  try {
    if (isTelegramUser(session.userKey)) {
      const asset = telegramAsset(parseStakeAsset(new URL(request.url).searchParams.get("asset")) ?? "sol") ?? "sol";
      if (asset === "ton") return Response.json({ error: "Telegram ranked duels use a TON deposit address." }, { status: 409 });
      const balance = await walletStakeBalance(wallet, asset);
      return Response.json({ ...balance, asset });
    }
    const balance = await walletRhiveBalance(wallet);
    return Response.json(balance);
  } catch {
    return Response.json({ error: rpcFailureMessage() }, { status: 503 });
  }
}
