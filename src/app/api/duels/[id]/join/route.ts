import { duelCard, getDuel, joinDuel, queueOrphanRefund, rankedEntry } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { ageAttested, hashNetwork } from "@/lib/session";
import { rhiveToBaseUnits } from "@/lib/rhive";
import { readSession } from "@/lib/session";
import { assertDailyWithinLimit, assertEntryWithinLimit, rhiveDecimals, verifyEntryPayment } from "@/lib/solana-server";
import { recordSpend, signatureUsed, spendOwner } from "@/lib/spends";
import { sql } from "@/lib/db";

async function orphanQueued(signature: string) {
  const rows = await sql<{ signature: string }>(
    `select signature from orphan_refunds where signature = $1`,
    [signature],
  );
  return rows.length > 0;
}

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
    const reserved = duel.reserved_by === session.userKey && duel.reserved_until && new Date(duel.reserved_until).getTime() > Date.now();
    if (!reserved) {
      return Response.json({ error: "Ranked duels are matched automatically. Use Find match." }, { status: 409 });
    }
    if (session.guest) return Response.json({ error: "Paid duels open inside Cherry." }, { status: 403 });
    if (!body.ageConfirmed || !ageAttested(session)) {
      return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
    }
    if (!body.signature) return Response.json({ error: "Missing payment signature" }, { status: 400 });
    const payer = session.paymentWallet ?? session.wallet;
    if (!payer) return Response.json({ error: "No paying wallet on this session." }, { status: 409 });

    if (duel.opponent_sig === body.signature && duel.opponent_key === session.userKey) {
      return Response.json({ duel: await duelCard(duel, session.userKey) });
    }
    if (await orphanQueued(body.signature)) {
      return Response.json({ error: "That duel is no longer open. Your $RHIVE entry is being refunded." }, { status: 409 });
    }

    const owner = await spendOwner(body.signature);
    if (owner && (owner.userKey !== session.userKey || owner.wallet !== payer)) {
      return Response.json({ error: "This payment was already used." }, { status: 409 });
    }
    if (!owner && (await signatureUsed(body.signature))) {
      return Response.json({ error: "This payment was already used." }, { status: 409 });
    }
    const decimals = await rhiveDecimals();
    if (!owner) {
      const spent = await sql<{ total: string }>(
        `select coalesce(sum(rhive_base_units), 0)::text as total from spends
          where wallet = $1 and created_at >= date_trunc('day', now() at time zone 'utc')`,
        [payer],
      );
      const entryError = await assertEntryWithinLimit(stake);
      if (entryError) return Response.json({ error: entryError }, { status: 409 });
      const nextSpend = Number(spent[0]?.total ?? 0) / 10 ** decimals + stake;
      const dailyError = await assertDailyWithinLimit(nextSpend);
      if (dailyError) {
        return Response.json({ error: dailyError }, { status: 409 });
      }
    }
    const problem = await verifyEntryPayment({
      signature: body.signature,
      payer,
      amountRhive: stake,
      duelId: id,
      notBefore: new Date(duel.created_at),
    });
    if (problem) return Response.json({ error: problem }, { status: 409 });
    if (!owner) {
      await recordSpend({
        signature: body.signature,
        userKey: session.userKey,
        wallet: payer,
        baseUnits: rhiveToBaseUnits(stake, decimals),
      });
    }
    signature = body.signature;
  }

  const result = await joinDuel(id, session, signature, stake > 0 ? await hashNetwork(requestAddress(request)) : null);
  if ("error" in result && result.error) {
    if (stake > 0 && signature) {
      const fresh = await getDuel(id);
      const payer = session.paymentWallet ?? session.wallet;
      if (fresh?.opponent_sig === signature && fresh.opponent_key === session.userKey) {
        return Response.json({ duel: await duelCard(fresh, session.userKey) });
      }
      if (payer) {
        await queueOrphanRefund({
          signature,
          duelId: id,
          wallet: payer,
          amountRhive: stake,
        });
      }
      return Response.json({ error: "That duel is no longer open. Your $RHIVE entry is being refunded." }, { status: 409 });
    }
    return Response.json({ error: result.error }, { status: 409 });
  }
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null });
}
