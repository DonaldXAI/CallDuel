import { createDuel, createPractice, duelCard, listMine, listOpenDuels, readGameType } from "@/lib/duels";
import { sql } from "@/lib/db";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { ageAttested, hashNetwork } from "@/lib/session";
import { entryAmountError, formatRhive, parseEntryAmount, rankedEntryDefault, rhiveMint, rhiveToBaseUnits } from "@/lib/rhive";
import { readSession } from "@/lib/session";
import { assertDailyWithinLimit, assertEntryWithinLimit, ensureTreasuryReady, rhiveDecimals, treasuryAddress } from "@/lib/solana-server";

export async function GET(request: Request) {
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const [open, mine] = await Promise.all([listOpenDuels(session.userKey), listMine(session.userKey)]);
  return Response.json({
    open: await Promise.all(open.map((row) => duelCard(row, session.userKey))),
    mine: await Promise.all(mine.map((row) => duelCard(row, session.userKey))),
  });
}

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  const active = await sql<{ count: string }>(
    `select count(*)::text as count from duels
      where creator_key = $1 and status in ('practice', 'awaiting_payment', 'open', 'live')`,
    [session.userKey],
  );
  if (Number(active[0]?.count ?? 0) >= 8) {
    return Response.json({ error: "Finish or cancel an open duel before starting another." }, { status: 429 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    practice?: boolean;
    paid?: boolean;
    ageConfirmed?: boolean;
    entryAmountRhive?: number;
    gameType?: string;
  };

  const gameType = readGameType(body.gameType);
  if (!gameType) return Response.json({ error: "Choose an open game." }, { status: 400 });

  if (body.practice) {
    const duel = await createPractice(session, gameType);
    return Response.json({ duel: duel ? await duelCard(duel, session.userKey) : null });
  }

  const paid = Boolean(body.paid);
  let entryAmount = 0;
  if (paid) {
    const played = await sql<{ count: string }>(
      `select count(*)::text as count from duels
        where entry_amount_rhive > 0
          and created_at > now() - interval '24 hours'
          and (creator_key = $1 or opponent_key = $1)
          and status in ('live', 'settling', 'paying', 'payout_pending', 'done')`,
      [session.userKey],
    );
    if (Number(played[0]?.count ?? 0) >= 8) {
      return Response.json({ error: "This account already played eight ranked duels today." }, { status: 429 });
    }
    const busy = await sql<{ count: string }>(
      `select count(*)::text as count from duels
        where entry_amount_rhive > 0
          and status in ('awaiting_payment', 'open', 'live', 'settling', 'paying', 'payout_pending', 'refund_pending')
          and (creator_key = $1 or opponent_key = $1 or reserved_by = $1)`,
      [session.userKey],
    );
    if (Number(busy[0]?.count ?? 0) > 0) {
      return Response.json({ error: "Finish or cancel your current ranked duel before starting another." }, { status: 409 });
    }
    if (session.guest || !session.paymentWallet) {
      return Response.json({ error: "Ranked duels need a connected wallet. Open CallDuel in Cherry to pay the entry." }, { status: 403 });
    }
    if (!body.ageConfirmed || !ageAttested(session)) {
      return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
    }
    if (!treasuryAddress()) {
      return Response.json({ error: "Paid duels are not open yet. Practice and free duels still are." }, { status: 409 });
    }
    entryAmount = parseEntryAmount(body.entryAmountRhive ?? rankedEntryDefault()) ?? 0;
    const amountError = entryAmountError(entryAmount || null);
    if (amountError) return Response.json({ error: amountError }, { status: 400 });
    const limitError = await assertEntryWithinLimit(entryAmount);
    if (limitError) return Response.json({ error: limitError }, { status: 409 });
    const treasuryError = await ensureTreasuryReady();
    if (treasuryError) return Response.json({ error: treasuryError }, { status: 409 });

    const decimals = await rhiveDecimals();
    const spent = await sql<{ total: string }>(
      `select coalesce(sum(rhive_base_units), 0)::text as total from spends
        where wallet = $1 and created_at >= date_trunc('day', now() at time zone 'utc')`,
      [session.paymentWallet],
    );
    const nextSpend = Number(spent[0]?.total ?? 0) / 10 ** decimals + entryAmount;
    const dailyError = await assertDailyWithinLimit(nextSpend);
    if (dailyError) {
      return Response.json({ error: dailyError }, { status: 409 });
    }
  }

  const duel = await createDuel(session, paid ? entryAmount : 0, paid ? await hashNetwork(requestAddress(request)) : null, gameType);
  return Response.json({
    duel: duel ? await duelCard(duel, session.userKey) : null,
    payment: paid
      ? {
          treasury: treasuryAddress(),
          mint: rhiveMint(),
          amountRhive: entryAmount,
          baseUnits: rhiveToBaseUnits(entryAmount, await rhiveDecimals()).toString(),
          label: `Enter ranked duel: pay ${formatRhive(entryAmount)}`,
        }
      : null,
  });
}
