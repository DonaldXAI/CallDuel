import { sql } from "@/lib/db";

export async function signatureUsed(signature: string): Promise<boolean> {
  const rows = await sql<{ signature: string }>(
    `select signature from spends where signature = $1
     union
     select creator_sig as signature from duels where creator_sig = $1
     union
     select opponent_sig as signature from duels where opponent_sig = $1
     union
     select signature from orphan_refunds where signature = $1
     limit 1`,
    [signature],
  );
  return rows.length > 0;
}

export async function spendOwner(signature: string): Promise<{ userKey: string; wallet: string } | null> {
  const rows = await sql<{ user_key: string; wallet: string }>(
    `select user_key, wallet from spends where signature = $1`,
    [signature],
  );
  const row = rows[0];
  return row ? { userKey: row.user_key, wallet: row.wallet } : null;
}

export async function recordSpend(input: {
  signature: string;
  userKey: string;
  wallet: string;
  baseUnits: bigint;
}) {
  await sql(
    `insert into spends (id, user_key, wallet, lamports, rhive_base_units, signature)
     values ($1, $2, $3, 0, $4, $5)
     on conflict (signature) do nothing`,
    [input.signature, input.userKey, input.wallet, input.baseUnits.toString(), input.signature],
  );
}
