import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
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
import { APP_ID, MAX_DAILY_OUTFLOW_USD, MAX_OUTFLOW_USD, TOKEN_DECIMALS } from "@/lib/cherry";
import { rhiveMint, rhiveToBaseUnits } from "@/lib/rhive";
import { rpcFetch, rpcUrl } from "@/lib/solana-rpc";

export { rpcUrl };

const MIN_TREASURY_SOL_LAMPORTS = 10_000_000;
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export function connection(): Connection {
  return new Connection(rpcUrl(), { commitment: "confirmed", fetch: rpcFetch });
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

async function usdValue(amountRhive: number): Promise<number | string> {
  const price = await rhivePriceUsd();
  if (price === null) return "$RHIVE price is unavailable. Try a ranked duel again shortly.";
  return amountRhive * price;
}

export async function assertEntryWithinLimit(amountRhive: number): Promise<string | null> {
  if (amountRhive <= 0) return null;
  const usd = await usdValue(amountRhive);
  if (typeof usd === "string") return usd;
  if (usd > MAX_OUTFLOW_USD) {
    return `This entry is about $${usd.toFixed(2)}, above the $${MAX_OUTFLOW_USD} cap for this app.`;
  }
  return null;
}

export async function assertDailyWithinLimit(amountRhive: number): Promise<string | null> {
  if (amountRhive <= 0) return null;
  const usd = await usdValue(amountRhive);
  if (typeof usd === "string") return usd;
  if (usd > MAX_DAILY_OUTFLOW_USD) {
    return "This wallet is at today's entry cap. Try again tomorrow.";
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
  let lamports: number;
  try {
    lamports = await conn.getBalance(treasury.publicKey, "confirmed");
  } catch {
    return "The Solana network check failed. Try again shortly.";
  }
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
  let lamports: number;
  try {
    lamports = await conn.getBalance(treasury.publicKey, "confirmed");
  } catch {
    return "The Solana network check failed. Try again shortly.";
  }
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

export async function walletRhiveBalance(owner: string): Promise<{ lamports: number; tokenAmount: string }> {
  const payer = new PublicKey(owner);
  const mint = new PublicKey(rhiveMint());
  const source = getAssociatedTokenAddressSync(mint, payer);
  const conn = connection();
  const lamports = await conn.getBalance(payer, "confirmed");
  try {
    const token = await conn.getTokenAccountBalance(source, "confirmed");
    return { lamports, tokenAmount: token.value.amount };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/could not find account|Invalid param/i.test(message)) {
      return { lamports, tokenAmount: "0" };
    }
    throw error;
  }
}

function tokenAmount(
  balances: Array<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }> | null | undefined,
  mint: string,
  owner: string,
): bigint {
  const row = balances?.find((item) => item.mint === mint && item.owner === owner);
  return row ? BigInt(row.uiTokenAmount.amount) : BigInt(0);
}

export function entryMemo(duelId: string) {
  return `callduel:entry:${duelId}`;
}

export async function verifyEntryPayment(input: {
  signature: string;
  payer: string;
  amountRhive: number;
  duelId: string;
  notBefore: Date;
}): Promise<string | null> {
  const treasury = treasuryAddress();
  if (!treasury) return "Paid duels are not open yet.";
  const tx = await connection().getTransaction(input.signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx || !tx.meta || tx.meta.err) return "The payment transaction was not confirmed.";
  if (!tx.blockTime) return "The payment time could not be confirmed.";
  const paidAt = tx.blockTime * 1000;
  if (paidAt < input.notBefore.getTime() - 120_000) return "The payment was made before this duel was created.";
  if (Date.now() - paidAt > 45 * 60_000) return "The payment is too old to use for this duel.";
  if (memoFromLogs(tx.meta.logMessages) !== entryMemo(input.duelId)) {
    return "The payment is not marked for this duel.";
  }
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

function memoFromLogs(logs: string[] | null | undefined): string | null {
  for (const line of logs ?? []) {
    const match = line.match(/Memo \(len \d+\): "([^"]*)"/);
    if (match?.[1]?.startsWith("callduel:")) return match[1];
  }
  return null;
}

export async function findTreasuryTransfer(input: {
  to: string;
  amountRhive: number;
  notBefore: Date;
  memo: string;
  alreadyRecorded: (signature: string) => Promise<boolean>;
}): Promise<string | null> {
  const treasury = treasuryAddress();
  if (!treasury) throw new Error("Paid duels are not open yet.");
  const conn = connection();
  const mintAddress = rhiveMint();
  const mint = new PublicKey(mintAddress);
  const treasuryAta = getAssociatedTokenAddressSync(mint, new PublicKey(treasury));
  let signatures;
  try {
    signatures = await conn.getSignaturesForAddress(treasuryAta, { limit: 50 }, "confirmed");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("could not find account")) return null;
    throw error;
  }
  const expected = rhiveToBaseUnits(input.amountRhive, await rhiveDecimals());
  const minTime = Math.floor(input.notBefore.getTime() / 1000) - 60;
  const reference = getAppReferenceKey(APP_ID).toBase58();
  const memoMatches: string[] = [];
  const legacyMatches: string[] = [];

  for (const row of signatures) {
    if (row.err || (row.blockTime != null && row.blockTime < minTime)) continue;
    const tx = await conn.getTransaction(row.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx?.meta || tx.meta.err) continue;
    const message = tx.transaction.message;
    const accountKeys = message.version === "legacy"
      ? message.getAccountKeys()
      : message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
    const keys = accountKeys.keySegments().flat().map((key: { toBase58(): string }) => key.toBase58());
    if (!keys.includes(reference)) continue;
    const treasuryBefore = tokenAmount(tx.meta.preTokenBalances, mintAddress, treasury);
    const treasuryAfter = tokenAmount(tx.meta.postTokenBalances, mintAddress, treasury);
    const recipientBefore = tokenAmount(tx.meta.preTokenBalances, mintAddress, input.to);
    const recipientAfter = tokenAmount(tx.meta.postTokenBalances, mintAddress, input.to);
    if (treasuryBefore - treasuryAfter !== expected || recipientAfter - recipientBefore !== expected) continue;
    const memo = memoFromLogs(tx.meta.logMessages);
    if (memo === input.memo) memoMatches.push(row.signature);
    else if (!memo) legacyMatches.push(row.signature);
  }

  if (memoMatches.length > 0) return memoMatches[0];
  const unusedLegacy: string[] = [];
  for (const signature of legacyMatches) {
    if (!(await input.alreadyRecorded(signature))) unusedLegacy.push(signature);
  }
  if (unusedLegacy.length === 1) return unusedLegacy[0];
  if (unusedLegacy.length > 1) throw new Error("More than one treasury transfer could match this payout.");
  return null;
}

export async function sendRhiveFromTreasury(to: string, amountRhive: number, memo: string): Promise<string> {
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
    new TransactionInstruction({
      keys: [],
      programId: MEMO_PROGRAM,
      data: Buffer.from(memo, "utf8"),
    }),
  );
  return sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
}
