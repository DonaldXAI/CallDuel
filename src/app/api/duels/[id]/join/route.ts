import { sql } from "@/lib/db";
import { duelCard, getDuel, joinDuel, rankedEntry } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { rhiveToBaseUnits } from "@/lib/rhive";
import { readSession } from "@/lib/session";
import { assertEntryWithinLimit, rhiveDecimals, verifyEntryPayment } from "@/lib/solana-server";
import { recordSpend, signatureUsed } from "@/lib/spends";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { signature?: string; ageConfirmed?: boolean };
  const duel = await getDuel(id);
  if (!duel) return Response.json({ error: "Duel not found" }, { status: 404 });

  const stake = rankedEntry(duel);
  let signature: string | null = null;
  if (stake > 0) {
    if (session.guest) return Response.json({ error: "Paid duels open inside Cherry." }, { status: 403 });
    if (!body.ageConfirmed) return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
    if (!body.signature) return Response.json({ error: "Missing payment signature" }, { status: 400 });
    const payer = session.paymentWallet ?? session.wallet;
    if (!payer) return Response.json({ error: "No paying wallet on this session." }, { status: 409 });
    if (await signatureUsed(body.signature)) {
      return Response.json({ error: "This payment was already used." }, { status: 409 });
    }
    const decimals = await rhiveDecimals();
    const spent = await sql<{ total: string }>(
      `select coalesce(sum(rhive_base_units), 0)::text as total from spends
        where wallet = $1 and created_at >= date_trunc('day', now() at time zone 'utc')`,
      [payer],
    );
    const nextSpend = Number(spent[0]?.total ?? 0) / 10 ** decimals + stake;
    const dailyError = await assertEntryWithinLimit(nextSpend);
    if (dailyError) {
      return Response.json({ error: "This wallet is at today's entry cap. Try again tomorrow." }, { status: 409 });
    }
    const problem = await verifyEntryPayment({ signature: body.signature, payer, amountRhive: stake });
    if (problem) return Response.json({ error: problem }, { status: 409 });
    signature = body.signature;
  }

  const result = await joinDuel(id, session, signature);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  if (stake > 0 && signature) {
    const payer = session.paymentWallet ?? session.wallet;
    if (payer) {
      await recordSpend({
        signature,
        userKey: session.userKey,
        wallet: payer,
        baseUnits: rhiveToBaseUnits(stake, await rhiveDecimals()),
      });
    }
  }
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null });
}
