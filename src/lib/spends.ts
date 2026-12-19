import { sql } from "@/lib/db";

export async function signatureUsed(signature: string): Promise<boolean> {
  const rows = await sql<{ signature: string }>(
    `select signature from spends where signature = $1
     union
     select creator_sig as signature from duels where creator_sig = $1
     union
     select opponent_sig as signature from duels where opponent_sig = $1
     limit 1`,
    [signature],
  );
  return rows.length > 0;
}

export async function recordSpend(input: {
  signature: string;
  userKey: string;
  wallet: string;
  baseUnits: bigint;
}) {
  await sql(
    `insert into spends (id, user_key, wallet, lamports, rhive_base_units, signature)
     values ($1, $2, $3, 0, $4, $5)`,
    [input.signature, input.userKey, input.wallet, input.baseUnits.toString(), input.signature],
  );
}
