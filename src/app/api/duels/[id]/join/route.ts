import { duelCard, duelStakeAsset, getDuel, joinDuel, queueOrphanRefund, rankedEntry } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { ageAttested, hashNetwork } from "@/lib/session";
import { quoteRankedEntry, verifyRankedPayment } from "@/lib/ranked-pay";
import { readSession } from "@/lib/session";
import { recordSpend, signatureUsed, spendOwner } from "@/lib/spends";
import { formatStake, isTelegramUser } from "@/lib/stake";
import { acceptOpponentDeposit } from "@/lib/telegram-deposit";
import { takeLimit } from "@/lib/limits";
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
      return Response.json({ error: "Join this ranked duel, or use Find match." }, { status: 409 });
    }
    if (session.guest) return Response.json({ error: "Paid duels need a signed-in wallet." }, { status: 403 });
    if (!body.ageConfirmed || !ageAttested(session)) {
      return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
    }
    if (isTelegramUser(session.userKey)) {
      if (!(await takeLimit(`sol-deposit:${session.userKey}`, 400, 10 * 60 * 1000))) {
        return Response.json({ error: "Too many deposit checks. Try again shortly." }, { status: 429 });
      }
      let accepted;
      try {
        accepted = await acceptOpponentDeposit(session, duel, await hashNetwork(requestAddress(request)));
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

    if (duel.opponent_sig === body.signature && duel.opponent_key === session.userKey) {
      return Response.json({ duel: await duelCard(duel, session.userKey) });
    }
    if (await orphanQueued(body.signature)) {
      return Response.json({ error: `That duel is no longer open. Your ${formatStake(stake, duelStakeAsset(duel))} entry is being refunded.` }, { status: 409 });
    }

    const owner = await spendOwner(body.signature);
    if (owner && (owner.userKey !== session.userKey || owner.wallet !== payer)) {
      return Response.json({ error: "This payment was already used." }, { status: 409 });
    }
    if (!owner && (await signatureUsed(body.signature))) {
      return Response.json({ error: "This payment was already used." }, { status: 409 });
    }
    if (!owner) {
      const quote = await quoteRankedEntry({
        userKey: session.userKey,
        wallet: payer,
        requestedAsset: duelStakeAsset(duel),
        requestedAmount: stake,
      });
      if ("error" in quote) return Response.json({ error: quote.error }, { status: quote.status });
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
          stakeAsset: duelStakeAsset(fresh ?? duel),
        });
      }
      return Response.json({ error: `That duel is no longer open. Your ${formatStake(stake, duelStakeAsset(duel))} entry is being refunded.` }, { status: 409 });
    }
    return Response.json({ error: result.error }, { status: 409 });
  }
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null });
}
