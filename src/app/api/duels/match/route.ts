import { duelCard, readGameType, reserveRankedMatch } from "@/lib/duels";
import { assertSameOriginWrite, blockedCountryResponse, requestAddress } from "@/lib/http";
import { parseEntryAmount, rankedEntryDefault, rhiveMint, rhiveToBaseUnits } from "@/lib/rhive";
import { ageAttested, hashNetwork, readSession } from "@/lib/session";
import { assertEntryWithinLimit, rhiveDecimals, treasuryAddress } from "@/lib/solana-server";

export async function POST(request: Request) {
  const cross = assertSameOriginWrite(request);
  if (cross) return cross;
  const blocked = await blockedCountryResponse(request);
  if (blocked) return blocked;
  const session = await readSession(request);
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
  if (session.guest || !session.paymentWallet) {
    return Response.json({ error: "Ranked duels need a connected wallet. Open CallDuel in Cherry to pay the entry." }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { ageConfirmed?: boolean; entryAmountRhive?: number; gameType?: string };
  const gameType = body.gameType === "all" || body.gameType === undefined ? "all" : readGameType(body.gameType);
  if (!gameType) return Response.json({ error: "Choose an open game." }, { status: 400 });
  if (!body.ageConfirmed || !ageAttested(session)) {
    return Response.json({ error: "Confirm you are 18 or older before a paid duel." }, { status: 403 });
  }
  if (!treasuryAddress()) {
    return Response.json({ error: "Paid duels are not open yet. Practice and free duels still are." }, { status: 409 });
  }
  const entry = parseEntryAmount(body.entryAmountRhive ?? rankedEntryDefault());
  if (entry === null) return Response.json({ error: "Enter a ranked entry in $RHIVE." }, { status: 400 });
  const limitError = await assertEntryWithinLimit(entry);
  if (limitError) return Response.json({ error: limitError }, { status: 409 });
  const reserved = await reserveRankedMatch(session, entry, await hashNetwork(requestAddress(request)), gameType);
  if ("error" in reserved && reserved.error) return Response.json({ error: reserved.error }, { status: 409 });
  const duel = reserved.duel;
  if (!duel) return Response.json({ error: "No ranked match is waiting at that entry." }, { status: 409 });
  const decimals = await rhiveDecimals();
  return Response.json({
    duel: await duelCard(duel, session.userKey),
    payment: {
      treasury: treasuryAddress(),
      mint: rhiveMint(),
      amountRhive: entry,
      baseUnits: rhiveToBaseUnits(entry, decimals).toString(),
    },
  });
}
