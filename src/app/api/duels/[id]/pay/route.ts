import { duelCard, getDuel, markCreatorPaid, rankedEntry } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { rhiveToBaseUnits } from "@/lib/rhive";
import { readSession } from "@/lib/session";
import { rhiveDecimals, verifyEntryPayment } from "@/lib/solana-server";
import { recordSpend, signatureUsed } from "@/lib/spends";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { signature?: string };
  if (!body.signature) return Response.json({ error: "Missing payment signature" }, { status: 400 });

  const duel = await getDuel(id);
  if (!duel || duel.creator_key !== session.userKey || duel.status !== "awaiting_payment") {
    return Response.json({ error: "This duel is not waiting for your payment." }, { status: 409 });
  }
  const payer = session.paymentWallet ?? session.wallet;
  if (!payer) return Response.json({ error: "No paying wallet on this session." }, { status: 409 });
  if (await signatureUsed(body.signature)) {
    return Response.json({ error: "This payment was already used." }, { status: 409 });
  }

  const amount = rankedEntry(duel);
  const problem = await verifyEntryPayment({
    signature: body.signature,
    payer,
    amountRhive: amount,
  });
  if (problem) return Response.json({ error: problem }, { status: 409 });

  await markCreatorPaid(id, body.signature);
  await recordSpend({
    signature: body.signature,
    userKey: session.userKey,
    wallet: payer,
    baseUnits: rhiveToBaseUnits(amount, await rhiveDecimals()),
  });
  const fresh = await getDuel(id);
  return Response.json({ duel: fresh ? await duelCard(fresh, session.userKey) : null });
}
