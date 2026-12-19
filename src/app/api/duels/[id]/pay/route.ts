import { STAKE_LAMPORTS } from "@/lib/cherry";
import { sql } from "@/lib/db";
import { duelCard, getDuel, markCreatorPaid } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { verifyEntryPayment } from "@/lib/solana-server";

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

  const problem = await verifyEntryPayment({
    signature: body.signature,
    payer,
    lamports: Number(duel.stake_lamports) || STAKE_LAMPORTS,
  });
  if (problem) return Response.json({ error: problem }, { status: 409 });

  await sql(
    `insert into spends (id, user_key, wallet, lamports, signature) values ($1, $2, $3, $4, $5)`,
    [body.signature, session.userKey, payer, Number(duel.stake_lamports), body.signature],
  );
  await markCreatorPaid(id, body.signature);
  const fresh = await getDuel(id);
  return Response.json({ duel: fresh ? await duelCard(fresh, session.userKey) : null });
}
