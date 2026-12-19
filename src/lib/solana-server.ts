import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { getAppReferenceKey, withAppReference } from "@cherrydotfun/miniapp-sdk/solana";
import { APP_ID, MAX_OUTFLOW_USD } from "@/lib/cherry";

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
}

export function connection(): Connection {
  return new Connection(rpcUrl(), "confirmed");
}

export function treasuryKeypair(): Keypair | null {
  const raw = process.env.DUEL_TREASURY_SECRET?.trim();
  if (!raw) return null;
  try {
    const bytes = raw.startsWith("[")
      ? Uint8Array.from(JSON.parse(raw) as number[])
      : Uint8Array.from(Buffer.from(raw, "base64"));
    return Keypair.fromSecretKey(bytes);
  } catch {
    return null;
  }
}

export function treasuryAddress(): string | null {
  return treasuryKeypair()?.publicKey.toBase58() ?? null;
}

export async function solPriceUsd(): Promise<number | null> {
  try {
    const response = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
      { signal: AbortSignal.timeout(4000), next: { revalidate: 60 } },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { solana?: { usd?: number } };
    const price = body.solana?.usd;
    return typeof price === "number" && price > 0 ? price : null;
  } catch {
    return null;
  }
}

export async function assertStakeWithinLimit(lamports: number): Promise<string | null> {
  if (lamports <= 0) return null;
  const price = await solPriceUsd();
  if (price === null) return "SOL price is unavailable. Try a paid duel again shortly.";
  const usd = (lamports / 1_000_000_000) * price;
  if (usd > MAX_OUTFLOW_USD) {
    return `This entry is about $${usd.toFixed(2)}, above the $${MAX_OUTFLOW_USD} cap for this app.`;
  }
  return null;
}

export async function verifyEntryPayment(input: {
  signature: string;
  payer: string;
  lamports: number;
}): Promise<string | null> {
  const treasury = treasuryAddress();
  if (!treasury) return "Paid duels are not open yet.";
  const tx = await connection().getTransaction(input.signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx || tx.meta?.err) return "The payment transaction was not confirmed.";
  const keys = tx.transaction.message.getAccountKeys().staticAccountKeys.map((key) => key.toBase58());
  if (!keys.includes(getAppReferenceKey(APP_ID).toBase58())) {
    return "The payment is missing the app reference key.";
  }
  const payerIndex = keys.indexOf(input.payer);
  const treasuryIndex = keys.indexOf(treasury);
  if (payerIndex < 0 || treasuryIndex < 0 || !tx.meta) return "The payment does not match this duel.";
  const paid = (tx.meta.preBalances[payerIndex] ?? 0) - (tx.meta.postBalances[payerIndex] ?? 0);
  const received = (tx.meta.postBalances[treasuryIndex] ?? 0) - (tx.meta.preBalances[treasuryIndex] ?? 0);
  if (received < input.lamports || paid < input.lamports) {
    return "The payment amount does not match the entry.";
  }
  const signer = keys[0];
  if (signer !== input.payer) return "The payment was not signed by the paying wallet.";
  return null;
}

export async function sendFromTreasury(to: string, lamports: number): Promise<string> {
  const treasury = treasuryKeypair();
  if (!treasury) throw new Error("Treasury is not configured");
  const ix = withAppReference(
    SystemProgram.transfer({
      fromPubkey: treasury.publicKey,
      toPubkey: new PublicKey(to),
      lamports,
    }),
    APP_ID,
  );
  const tx = new Transaction().add(ix);
  return sendAndConfirmTransaction(connection(), tx, [treasury], { commitment: "confirmed" });
}
