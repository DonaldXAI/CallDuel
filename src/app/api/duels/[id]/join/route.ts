import { STAKE_LAMPORTS } from "@/lib/cherry";
import { sql } from "@/lib/db";
import { duelCard, getDuel, joinDuel } from "@/lib/duels";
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
  const body = (await request.json().catch(() => ({}))) as { signature?: string; ageConfirmed?: boolean };
  const duel = await getDuel(id);
  if (!duel) return Response.json({ error: "Duel not found" }, { status: 404 });

  const stake = Number(duel.stake_lamports);
  let signature: string | null = null;
  if (stake > 0) {
    if (session.guest) return Response.json({ error: "Paid duels open inside Cherry." }, { status: 403 });
    if (!body.ageConfirmed) return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
    if (!body.signature) return Response.json({ error: "Missing payment signature" }, { status: 400 });
    const payer = session.paymentWallet ?? session.wallet;
    if (!payer) return Response.json({ error: "No paying wallet on this session." }, { status: 409 });
    const problem = await verifyEntryPayment({ signature: body.signature, payer, lamports: stake || STAKE_LAMPORTS });
    if (problem) return Response.json({ error: problem }, { status: 409 });
    signature = body.signature;
    await sql(
      `insert into spends (id, user_key, wallet, lamports, signature) values ($1, $2, $3, $4, $5)
       on conflict (signature) do nothing`,
      [signature, session.userKey, payer, stake, signature],
    );
  }

  const result = await joinDuel(id, session, signature);
  if ("error" in result && result.error) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({ duel: result.duel ? await duelCard(result.duel, session.userKey) : null });
}
