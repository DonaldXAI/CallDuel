import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getOrCreateAssociatedTokenAccount,
  TokenAccountNotFoundError,
} from "@solana/spl-token";
import { getAppReferenceKey, withAppReference } from "@cherrydotfun/miniapp-sdk/solana";
import { APP_ID, MAX_OUTFLOW_USD, TOKEN_DECIMALS } from "@/lib/cherry";
import { rhiveMint, rhiveToBaseUnits } from "@/lib/rhive";

const MIN_TREASURY_SOL_LAMPORTS = 10_000_000;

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

export async function rhiveDecimals(): Promise<number> {
  try {
    const mint = await getMint(connection(), new PublicKey(rhiveMint()));
    return mint.decimals;
  } catch {
    return TOKEN_DECIMALS;
  }
}

export async function rhivePriceUsd(): Promise<number | null> {
  try {
    const response = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${rhiveMint()}`, {
      signal: AbortSignal.timeout(4000),
      next: { revalidate: 60 },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Array<{ id?: string; usdPrice?: number }>;
    const price = body.find((row) => row.id === rhiveMint())?.usdPrice;
    return typeof price === "number" && price > 0 ? price : null;
  } catch {
    return null;
  }
}

export async function assertEntryWithinLimit(amountRhive: number): Promise<string | null> {
  if (amountRhive <= 0) return null;
  const price = await rhivePriceUsd();
  if (price === null) return "$RHIVE price is unavailable. Try a ranked duel again shortly.";
  const usd = amountRhive * price;
  if (usd > MAX_OUTFLOW_USD) {
    return `This entry is about $${usd.toFixed(2)}, above the $${MAX_OUTFLOW_USD} cap for this app.`;
  }
  return null;
}

async function treasuryRhiveBalance(owner: PublicKey, mint: PublicKey): Promise<bigint> {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try {
    const account = await getAccount(connection(), ata);
    return account.amount;
  } catch (error) {
    if (error instanceof TokenAccountNotFoundError) return BigInt(0);
    throw error;
  }
}

export async function assertTreasuryCanSettle(neededRhive: number): Promise<string | null> {
  const treasury = treasuryKeypair();
  if (!treasury) return "Paid duels are not open yet.";
  const conn = connection();
  const lamports = await conn.getBalance(treasury.publicKey, "confirmed");
  if (lamports < MIN_TREASURY_SOL_LAMPORTS) {
    return "The treasury wallet needs more SOL for network fees and token-account rent.";
  }
  const mint = new PublicKey(rhiveMint());
  const decimals = await rhiveDecimals();
  const balance = await treasuryRhiveBalance(treasury.publicKey, mint);
  if (balance < rhiveToBaseUnits(neededRhive, decimals)) {
    return "The treasury wallet needs more $RHIVE to pay this ranked duel.";
  }
  return null;
}

export async function ensureTreasuryReady(): Promise<string | null> {
  const treasury = treasuryKeypair();
  if (!treasury) return "Paid duels are not open yet. Practice and free duels still are.";
  const conn = connection();
  const lamports = await conn.getBalance(treasury.publicKey, "confirmed");
  if (lamports < MIN_TREASURY_SOL_LAMPORTS) {
    return "The treasury wallet needs more SOL for network fees and token-account rent.";
  }
  try {
    await getOrCreateAssociatedTokenAccount(conn, treasury, new PublicKey(rhiveMint()), treasury.publicKey);
  } catch {
    return "The treasury $RHIVE account could not be opened. Add SOL for rent and try again.";
  }
  return null;
}

function tokenAmount(
  balances: Array<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }> | null | undefined,
  mint: string,
  owner: string,
): bigint {
  const row = balances?.find((item) => item.mint === mint && item.owner === owner);
  return row ? BigInt(row.uiTokenAmount.amount) : BigInt(0);
}

export async function verifyEntryPayment(input: {
  signature: string;
  payer: string;
  amountRhive: number;
}): Promise<string | null> {
  const treasury = treasuryAddress();
  if (!treasury) return "Paid duels are not open yet.";
  const tx = await connection().getTransaction(input.signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx || !tx.meta || tx.meta.err) return "The payment transaction was not confirmed.";
  const meta = tx.meta;
  const message = tx.transaction.message;
  const accountKeys = message.version === "legacy"
    ? message.getAccountKeys()
    : message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses });
  const allKeys = accountKeys.keySegments().flat().map((key: { toBase58(): string }) => key.toBase58());
  if (!allKeys.includes(getAppReferenceKey(APP_ID).toBase58())) {
    return "The payment is missing the app reference key.";
  }
  if (allKeys[0] !== input.payer) return "The payment was not signed by the paying wallet.";

  const mint = rhiveMint();
  const treasuryAta = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(treasury)).toBase58();
  if (!allKeys.includes(treasuryAta)) {
    return "The payment did not go to the treasury $RHIVE account.";
  }
  const decimals = await rhiveDecimals();
  const expected = rhiveToBaseUnits(input.amountRhive, decimals);
  const treasuryBefore = tokenAmount(meta.preTokenBalances, mint, treasury);
  const treasuryAfter = tokenAmount(meta.postTokenBalances, mint, treasury);
  const payerBefore = tokenAmount(meta.preTokenBalances, mint, input.payer);
  const payerAfter = tokenAmount(meta.postTokenBalances, mint, input.payer);
  if (treasuryAfter - treasuryBefore !== expected || payerBefore - payerAfter !== expected) {
    return "The payment did not transfer the exact $RHIVE entry to the treasury.";
  }
  return null;
}

export async function sendRhiveFromTreasury(to: string, amountRhive: number): Promise<string> {
  const treasury = treasuryKeypair();
  if (!treasury) throw new Error("Treasury is not configured");
  const problem = await assertTreasuryCanSettle(amountRhive);
  if (problem) throw new Error(problem);

  const conn = connection();
  const mint = new PublicKey(rhiveMint());
  const decimals = await rhiveDecimals();
  const destinationOwner = new PublicKey(to);
  const source = getAssociatedTokenAddressSync(mint, treasury.publicKey);
  const destination = getAssociatedTokenAddressSync(mint, destinationOwner);
  const amount = rhiveToBaseUnits(amountRhive, decimals);

  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(
      treasury.publicKey,
      destination,
      destinationOwner,
      mint,
    ),
    withAppReference(
      createTransferCheckedInstruction(
        source,
        mint,
        destination,
        treasury.publicKey,
        amount,
        decimals,
      ),
      APP_ID,
    ),
  );
  return sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
}
