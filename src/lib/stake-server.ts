import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";
import { MAX_DAILY_OUTFLOW_USD, MAX_OUTFLOW_USD } from "@/lib/cherry";
import {
  USDC_DECIMALS,
  USDC_MINT,
  stakeBaseUnits,
  stakeSymbol,
  type StakeAsset,
  type TelegramStakeAsset,
} from "@/lib/stake";
import { connection, entryMemo, treasuryAddress, treasuryKeypair } from "@/lib/solana-server";

const MIN_TREASURY_SOL_LAMPORTS = 20_000_000;
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const SOL_PRICE_MINT = "So11111111111111111111111111111111111111112";

function tokenAmount(
  balances: Array<{ mint: string; owner?: string; uiTokenAmount: { amount: string } }> | null | undefined,
  mint: string,
  owner: string,
): bigint {
  const row = balances?.find((item) => item.mint === mint && item.owner === owner);
  return row ? BigInt(row.uiTokenAmount.amount) : BigInt(0);
}

function memoFromLogs(logs: string[] | null | undefined): string | null {
  for (const line of logs ?? []) {
    const match = line.match(/Memo \(len \d+\): "([^"]*)"/);
    if (match?.[1]?.startsWith("callduel:")) return match[1];
  }
  return null;
}

function accountKeys(tx: {
  meta: { loadedAddresses?: { writable: PublicKey[]; readonly: PublicKey[] } | null };
  transaction: { message: { version?: string; getAccountKeys: (input?: { accountKeysFromLookups?: unknown }) => { keySegments: () => Array<Array<{ toBase58(): string }>> } } };
}): string[] {
  const message = tx.transaction.message;
  const keys = message.version === "legacy"
    ? message.getAccountKeys()
    : message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
  return keys.keySegments().flat().map((key) => key.toBase58());
}

async function solPriceUsd(): Promise<number | null> {
  try {
    const response = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${SOL_PRICE_MINT}`, {
      signal: AbortSignal.timeout(4000),
      next: { revalidate: 60 },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Array<{ id?: string; usdPrice?: number }>;
    const price = body.find((row) => row.id === SOL_PRICE_MINT)?.usdPrice;
    return typeof price === "number" && price > 0 ? price : null;
  } catch {
    return null;
  }
}

export async function stakeUsdValue(asset: TelegramStakeAsset, amount: number): Promise<number | string> {
  if (asset === "usdc" || asset === "ton") return amount;
  const price = await solPriceUsd();
  if (price === null) return "SOL price is unavailable. Try a ranked duel again shortly.";
  return amount * price;
}

export async function assertTelegramEntryWithinLimit(asset: TelegramStakeAsset, amount: number): Promise<string | null> {
  const usd = await stakeUsdValue(asset, amount);
  if (typeof usd === "string") return usd;
  if (usd > MAX_OUTFLOW_USD) {
    return `This entry is about $${usd.toFixed(2)}, above the $${MAX_OUTFLOW_USD} cap for this app.`;
  }
  return null;
}

export async function assertTelegramDailyWithinLimit(asset: TelegramStakeAsset, amount: number): Promise<string | null> {
  const usd = await stakeUsdValue(asset, amount);
  if (typeof usd === "string") return usd;
  if (usd > MAX_DAILY_OUTFLOW_USD) return "This wallet is at today's entry cap. Try again tomorrow.";
  return null;
}

export async function ensureTelegramTreasury(asset: TelegramStakeAsset): Promise<string | null> {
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
  if (asset === "usdc") {
    try {
      await getOrCreateAssociatedTokenAccount(conn, treasury, new PublicKey(USDC_MINT), treasury.publicKey);
    } catch {
      return "The treasury USDC account could not be opened. Add SOL for rent and try again.";
    }
  }
  return null;
}

export async function walletStakeBalance(owner: string, asset: TelegramStakeAsset): Promise<{ lamports: number; tokenAmount: string }> {
  const payer = new PublicKey(owner);
  const conn = connection();
  const lamports = await conn.getBalance(payer, "confirmed");
  if (asset === "sol") return { lamports, tokenAmount: String(lamports) };
  const source = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), payer);
  try {
    const token = await conn.getTokenAccountBalance(source, "confirmed");
    return { lamports, tokenAmount: token.value.amount };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/could not find account|Invalid param/i.test(message)) return { lamports, tokenAmount: "0" };
    throw error;
  }
}

export async function verifyTelegramEntryPayment(input: {
  signature: string;
  payer: string;
  asset: TelegramStakeAsset;
  amount: number;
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
  const keys = accountKeys(tx as never);
  if (keys[0] !== input.payer) return "The payment was not signed by the paying wallet.";
  const expected = stakeBaseUnits(input.asset, input.amount);

  if (input.asset === "sol") {
    const treasuryIndex = keys.indexOf(treasury);
    const payerIndex = keys.indexOf(input.payer);
    if (treasuryIndex < 0 || payerIndex < 0) return "The payment did not go to the treasury wallet.";
    const treasuryDelta = BigInt(tx.meta.postBalances[treasuryIndex] ?? 0) - BigInt(tx.meta.preBalances[treasuryIndex] ?? 0);
    const payerDelta = BigInt(tx.meta.preBalances[payerIndex] ?? 0) - BigInt(tx.meta.postBalances[payerIndex] ?? 0);
    if (treasuryDelta !== expected || payerDelta < expected) {
      return "The payment did not transfer the exact SOL entry to the treasury.";
    }
    return null;
  }

  const mint = USDC_MINT;
  const treasuryAta = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(treasury)).toBase58();
  if (!keys.includes(treasuryAta)) return "The payment did not go to the treasury USDC account.";
  const treasuryBefore = tokenAmount(tx.meta.preTokenBalances, mint, treasury);
  const treasuryAfter = tokenAmount(tx.meta.postTokenBalances, mint, treasury);
  const payerBefore = tokenAmount(tx.meta.preTokenBalances, mint, input.payer);
  const payerAfter = tokenAmount(tx.meta.postTokenBalances, mint, input.payer);
  if (treasuryAfter - treasuryBefore !== expected || payerBefore - payerAfter !== expected) {
    return "The payment did not transfer the exact USDC entry to the treasury.";
  }
  return null;
}

export async function findTelegramTreasuryTransfer(input: {
  to: string;
  asset: TelegramStakeAsset;
  amount: number;
  notBefore: Date;
  memo: string;
  alreadyRecorded: (signature: string) => Promise<boolean>;
}): Promise<string | null> {
  const treasury = treasuryAddress();
  if (!treasury) throw new Error("Paid duels are not open yet.");
  const conn = connection();
  const expected = stakeBaseUnits(input.asset, input.amount);
  const address = input.asset === "sol"
    ? new PublicKey(treasury)
    : getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), new PublicKey(treasury));
  let signatures;
  try {
    signatures = await conn.getSignaturesForAddress(address, { limit: 50 }, "confirmed");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("could not find account")) return null;
    throw error;
  }
  const minTime = Math.floor(input.notBefore.getTime() / 1000) - 60;
  const matches: string[] = [];
  for (const row of signatures) {
    if (row.err || (row.blockTime != null && row.blockTime < minTime)) continue;
    const tx = await conn.getTransaction(row.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx?.meta || tx.meta.err) continue;
    if (memoFromLogs(tx.meta.logMessages) !== input.memo) continue;
    const keys = accountKeys(tx as never);
    if (input.asset === "sol") {
      const treasuryIndex = keys.indexOf(treasury);
      const recipientIndex = keys.indexOf(input.to);
      if (treasuryIndex < 0 || recipientIndex < 0) continue;
      const sent = BigInt(tx.meta.preBalances[treasuryIndex] ?? 0) - BigInt(tx.meta.postBalances[treasuryIndex] ?? 0);
      const received = BigInt(tx.meta.postBalances[recipientIndex] ?? 0) - BigInt(tx.meta.preBalances[recipientIndex] ?? 0);
      if (received !== expected || sent < expected) continue;
    } else {
      const treasuryBefore = tokenAmount(tx.meta.preTokenBalances, USDC_MINT, treasury);
      const treasuryAfter = tokenAmount(tx.meta.postTokenBalances, USDC_MINT, treasury);
      const recipientBefore = tokenAmount(tx.meta.preTokenBalances, USDC_MINT, input.to);
      const recipientAfter = tokenAmount(tx.meta.postTokenBalances, USDC_MINT, input.to);
      if (treasuryBefore - treasuryAfter !== expected || recipientAfter - recipientBefore !== expected) continue;
    }
    matches.push(row.signature);
  }
  const unused: string[] = [];
  for (const signature of matches) {
    if (!(await input.alreadyRecorded(signature))) unused.push(signature);
  }
  if (unused.length === 1) return unused[0];
  if (unused.length > 1) throw new Error("More than one treasury transfer could match this payout.");
  return null;
}

export async function sendTelegramStakeFromTreasury(to: string, asset: TelegramStakeAsset, amount: number, memo: string): Promise<string> {
  const treasury = treasuryKeypair();
  if (!treasury) throw new Error("Treasury is not configured");
  const problem = await ensureTelegramTreasury(asset);
  if (problem) throw new Error(problem);
  const conn = connection();
  const destination = new PublicKey(to);
  const base = stakeBaseUnits(asset, amount);
  const tx = new Transaction();

  if (asset === "sol") {
    const balance = await conn.getBalance(treasury.publicKey, "confirmed");
    if (BigInt(balance) < base + BigInt(MIN_TREASURY_SOL_LAMPORTS)) {
      throw new Error("The treasury wallet needs more SOL to pay this ranked duel.");
    }
    tx.add(SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: destination, lamports: base }));
  } else {
    const mint = new PublicKey(USDC_MINT);
    const source = getAssociatedTokenAddressSync(mint, treasury.publicKey);
    const recipient = getAssociatedTokenAddressSync(mint, destination);
    const held = await conn.getTokenAccountBalance(source, "confirmed").catch(() => null);
    if (!held || BigInt(held.value.amount) < base) {
      throw new Error("The treasury wallet needs more USDC to pay this ranked duel.");
    }
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, recipient, destination, mint),
      createTransferCheckedInstruction(source, mint, recipient, treasury.publicKey, base, USDC_DECIMALS),
    );
  }

  tx.add(new TransactionInstruction({
    keys: [],
    programId: MEMO_PROGRAM,
    data: Buffer.from(memo, "utf8"),
  }));
  return sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
}

export function solDepositMemo(duelId: string, role: "creator" | "opponent") {
  return `callduel:entry:${duelId}:${role}`;
}

export function solPayUrl(address: string, amount: number, memo?: string) {
  const params = new URLSearchParams({
    amount: String(amount),
    label: "CallDuel",
    message: "Ranked duel entry",
  });
  if (memo) params.set("memo", memo);
  return `solana:${address}?${params.toString()}`;
}

export async function readSolDeposit(address: string, amount: number, notBefore: Date): Promise<{ signature: string; payer: string; lamports: number } | null> {
  const conn = connection();
  const owner = new PublicKey(address);
  const expected = stakeBaseUnits("sol", amount);
  const lamports = await conn.getBalance(owner, "confirmed");
  if (BigInt(lamports) < expected) return null;
  const signatures = await conn.getSignaturesForAddress(owner, { limit: 20 }, "confirmed");
  const minTime = Math.floor(notBefore.getTime() / 1000) - 60;
  for (const row of signatures) {
    if (row.err || (row.blockTime != null && row.blockTime < minTime)) continue;
    const tx = await conn.getTransaction(row.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx?.meta || tx.meta.err) continue;
    const keys = accountKeys(tx as never);
    const depositIndex = keys.indexOf(address);
    const payer = keys[0];
    if (depositIndex < 0 || !payer || payer === address) continue;
    const received = BigInt(tx.meta.postBalances[depositIndex] ?? 0) - BigInt(tx.meta.preBalances[depositIndex] ?? 0);
    if (received < expected) continue;
    return { signature: row.signature, payer, lamports };
  }
  return null;
}

export async function sweepSolDeposit(secretKey: Uint8Array): Promise<string | null> {
  const treasury = treasuryAddress();
  if (!treasury) throw new Error("Paid duels are not open yet.");
  const conn = connection();
  const deposit = Keypair.fromSecretKey(secretKey);
  const lamports = await conn.getBalance(deposit.publicKey, "confirmed");
  const fee = 5_000;
  if (lamports <= fee) return null;
  const tx = new Transaction().add(SystemProgram.transfer({
    fromPubkey: deposit.publicKey,
    toPubkey: new PublicKey(treasury),
    lamports: lamports - fee,
  }));
  return sendAndConfirmTransaction(conn, tx, [deposit], { commitment: "confirmed" });
}

export async function refundSolDeposit(secretKey: Uint8Array, payer: string, amount: number): Promise<string> {
  const conn = connection();
  const deposit = Keypair.fromSecretKey(secretKey);
  const expected = stakeBaseUnits("sol", amount);
  const lamports = await conn.getBalance(deposit.publicKey, "confirmed");
  const fee = 5_000;
  const send = BigInt(lamports - fee) < expected ? BigInt(Math.max(lamports - fee, 0)) : expected;
  if (send <= BigInt(0)) throw new Error("The deposit wallet has no SOL to refund.");
  const tx = new Transaction().add(SystemProgram.transfer({
    fromPubkey: deposit.publicKey,
    toPubkey: new PublicKey(payer),
    lamports: send,
  }));
  return sendAndConfirmTransaction(conn, tx, [deposit], { commitment: "confirmed" });
}

export async function findSolEntryDeposit(input: {
  memo: string;
  amount: number;
  notBefore: Date;
  alreadyRecorded: (signature: string) => Promise<boolean>;
}): Promise<{ signature: string; payer: string } | null> {
  const treasury = treasuryAddress();
  if (!treasury) return null;
  const conn = connection();
  const expected = stakeBaseUnits("sol", input.amount);
  let signatures;
  try {
    signatures = await conn.getSignaturesForAddress(new PublicKey(treasury), { limit: 40 }, "confirmed");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("could not find account")) return null;
    throw error;
  }
  const minTime = Math.floor(input.notBefore.getTime() / 1000) - 60;
  const matches: Array<{ signature: string; payer: string; blockTime: number }> = [];
  for (const row of signatures) {
    if (row.err || (row.blockTime != null && row.blockTime < minTime)) continue;
    if (await input.alreadyRecorded(row.signature)) continue;
    const tx = await conn.getTransaction(row.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx?.meta || tx.meta.err || !tx.blockTime) continue;
    if (memoFromLogs(tx.meta.logMessages) !== input.memo) continue;
    const keys = accountKeys(tx as never);
    const treasuryIndex = keys.indexOf(treasury);
    const payer = keys[0];
    const payerIndex = payer ? keys.indexOf(payer) : -1;
    if (treasuryIndex < 0 || payerIndex < 0 || !payer || payer === treasury) continue;
    const treasuryDelta = BigInt(tx.meta.postBalances[treasuryIndex] ?? 0) - BigInt(tx.meta.preBalances[treasuryIndex] ?? 0);
    const payerDelta = BigInt(tx.meta.preBalances[payerIndex] ?? 0) - BigInt(tx.meta.postBalances[payerIndex] ?? 0);
    if (treasuryDelta !== expected || payerDelta < expected) continue;
    matches.push({ signature: row.signature, payer, blockTime: tx.blockTime });
  }
  matches.sort((left, right) => left.blockTime - right.blockTime);
  const first = matches[0];
  return first ? { signature: first.signature, payer: first.payer } : null;
}

export function telegramAsset(asset: StakeAsset | null | undefined): TelegramStakeAsset | null {
  return asset === "sol" || asset === "usdc" || asset === "ton" ? asset : null;
}

export function stakePayLabel(asset: TelegramStakeAsset, amount: number): string {
  return `Enter ranked duel: pay ${amount} ${stakeSymbol(asset)}`;
}
