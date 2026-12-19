import { duelCard, getDuel, markCreatorPaid, queueOrphanRefund, rankedEntry } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { rhiveToBaseUnits } from "@/lib/rhive";
import { ageAttested, readSession } from "@/lib/session";
import { rhiveDecimals, verifyEntryPayment } from "@/lib/solana-server";
import { recordSpend, signatureUsed, spendOwner } from "@/lib/spends";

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
  if (!body.signature) return Response.json({ error: "Missing payment signature" }, { status: 400 });

  const duel = await getDuel(id);
  if (!duel || duel.creator_key !== session.userKey) {
    return Response.json({ error: "This duel is not waiting for your payment." }, { status: 409 });
  }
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
  const problem = await verifyEntryPayment({
    signature: body.signature,
    payer,
    amountRhive: amount,
    duelId: id,
    notBefore: new Date(duel.created_at),
  });
  if (problem) return Response.json({ error: problem }, { status: 409 });
  if (!owner) {
    await recordSpend({
      signature: body.signature,
      userKey: session.userKey,
      wallet: payer,
      baseUnits: rhiveToBaseUnits(amount, await rhiveDecimals()),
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
    });
    return Response.json({ error: "This duel can no longer take that payment. Your $RHIVE entry is being refunded." }, { status: 409 });
  }
  return Response.json({ duel: fresh ? await duelCard(fresh, session.userKey) : null });
}
