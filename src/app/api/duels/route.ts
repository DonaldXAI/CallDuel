import { STAKE_LAMPORTS } from "@/lib/cherry";
import { createDuel, createPractice, duelCard, listMine, listOpenDuels } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse } from "@/lib/http";
import { readSession } from "@/lib/session";
import { assertStakeWithinLimit, treasuryAddress } from "@/lib/solana-server";
import { sql } from "@/lib/db";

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

  const body = (await request.json().catch(() => ({}))) as {
    practice?: boolean;
    paid?: boolean;
    ageConfirmed?: boolean;
  };

  if (body.practice) {
    const duel = await createPractice(session);
    return Response.json({ duel: duel ? await duelCard(duel, session.userKey) : null });
  }

  const paid = Boolean(body.paid);
  if (paid) {
    if (session.guest || !session.paymentWallet) {
      return Response.json({ error: "Paid duels open inside Cherry, with your wallet already connected." }, { status: 403 });
    }
    if (!body.ageConfirmed) {
      return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
    }
    if (!treasuryAddress()) {
      return Response.json({ error: "Paid duels are not open yet. Practice and free duels still are." }, { status: 409 });
    }
    const limitError = await assertStakeWithinLimit(STAKE_LAMPORTS);
    if (limitError) return Response.json({ error: limitError }, { status: 409 });
    const spent = await sql<{ total: string }>(
      `select coalesce(sum(lamports), 0)::text as total from spends
        where wallet = $1 and created_at >= date_trunc('day', now() at time zone 'utc')`,
      [session.paymentWallet],
    );
    if (Number(spent[0]?.total ?? 0) + STAKE_LAMPORTS > 400_000_000) {
      return Response.json({ error: "This wallet is at today's entry cap. Try again tomorrow." }, { status: 409 });
    }
  }

  const duel = await createDuel(session, paid ? STAKE_LAMPORTS : 0);
  return Response.json({
    duel: duel ? await duelCard(duel, session.userKey) : null,
    payment: paid
      ? {
          treasury: treasuryAddress(),
          lamports: STAKE_LAMPORTS,
          label: "Enter ranked duel: pay 0.02 SOL",
        }
      : null,
  });
}
