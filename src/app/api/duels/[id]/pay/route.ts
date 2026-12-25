import { duelCard, getDuel, markCreatorPaid, queueOrphanRefund, rankedEntry } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { verifyRankedPayment } from "@/lib/ranked-pay";
import { ageAttested, readSession } from "@/lib/session";
import { recordSpend, signatureUsed, spendOwner } from "@/lib/spends";
import { formatStake, isTelegramUser } from "@/lib/stake";
import { duelStakeAsset } from "@/lib/duels";
import { acceptCreatorDeposit } from "@/lib/telegram-deposit";
import { takeLimit } from "@/lib/limits";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (session.guest || !ageAttested(session)) {
    return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
  }
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { signature?: string };
  const duel = await getDuel(id);
  if (!duel || duel.creator_key !== session.userKey) {
    return Response.json({ error: "This duel is not waiting for your payment." }, { status: 409 });
  }
  if (isTelegramUser(session.userKey)) {
      if (!(await takeLimit(`sol-deposit:${session.userKey}`, 400, 10 * 60 * 1000))) {
      return Response.json({ error: "Too many deposit checks. Try again shortly." }, { status: 429 });
    }
    let accepted;
    try {
      accepted = await acceptCreatorDeposit(session, duel);
    } catch {
      return Response.json({ pending: true, notice: "Checking the TON deposit. Leave this screen open." });
    }
    if ("pending" in accepted) return Response.json({ pending: true, notice: "notice" in accepted ? accepted.notice : undefined });
    if ("error" in accepted) return Response.json({ error: accepted.error }, { status: accepted.status });
    return Response.json({ duel: accepted.duel ? await duelCard(accepted.duel, session.userKey) : null });
  }
  if (!body.signature) return Response.json({ error: "Missing payment signature" }, { status: 400 });
  const payer = session.paymentWallet ?? session.wallet;
  if (!payer) return Response.json({ error: "No paying wallet on this session." }, { status: 409 });
  if (duel.creator_sig === body.signature) {
    return Response.json({ duel: await duelCard(duel, session.userKey) });
  }

  const amount = rankedEntry(duel);
  const owner = await spendOwner(body.signature);
  if (owner && (owner.userKey !== session.userKey || owner.wallet !== payer)) {
    return Response.json({ error: "This payment was already used." }, { status: 409 });
  }
  if (!owner && (await signatureUsed(body.signature))) {
    return Response.json({ error: "This payment was already used." }, { status: 409 });
  }
  const checked = await verifyRankedPayment({
    userKey: session.userKey,
    signature: body.signature,
    payer,
    duel,
  });
  if ("error" in checked) return Response.json({ error: checked.error }, { status: 409 });
  if (!owner) {
    await recordSpend({
      signature: body.signature,
      userKey: session.userKey,
      wallet: payer,
      baseUnits: checked.baseUnits,
      stakeAsset: checked.asset,
    });
  }

  const opened = duel.status === "awaiting_payment" ? await markCreatorPaid(id, body.signature) : false;
  const fresh = await getDuel(id);
  if (!opened || fresh?.creator_sig !== body.signature) {
    await queueOrphanRefund({
      signature: body.signature,
      duelId: id,
      wallet: payer,
      amountRhive: amount,
      stakeAsset: duelStakeAsset(duel),
    });
    return Response.json({ error: `This duel can no longer take that payment. Your ${formatStake(amount, duelStakeAsset(duel))} entry is being refunded.` }, { status: 409 });
  }
  return Response.json({ duel: fresh ? await duelCard(fresh, session.userKey) : null });
}
