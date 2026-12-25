import { createHash, pbkdf2Sync } from "node:crypto";
import { Address, beginCell, internal, SendMode, toNano } from "@ton/core";
import { deriveEd25519Path, keyPairFromSeed, mnemonicNew, mnemonicToPrivateKey } from "@ton/crypto";
import { TonClient, WalletContractV4, WalletContractV5R1 } from "@ton/ton";

const FEE_RESERVE = toNano("0.05");
const priceCache = globalThis as unknown as { tonUsd?: { price: number; at: number } };

export type TonKey = {
  publicKey: Buffer;
  secretKey: Buffer;
};

function endpoint() {
  return process.env.TONCENTER_ENDPOINT?.trim() || "https://toncenter.com/api/v2/jsonRPC";
}

function client() {
  return new TonClient({
    endpoint: endpoint(),
    apiKey: process.env.TONCENTER_API_KEY?.trim() || undefined,
    timeout: 15_000,
  });
}

async function withTonRetry<T>(read: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
    }
  }
  throw last;
}

async function tonTransactions(address: Address, limit: number) {
  return withTonRetry(async () => {
    try {
      return await client().getTransactions(address, { limit, archival: true });
    } catch {
      return await client().getTransactions(address, { limit });
    }
  });
}

export function tonTreasuryConfigured(): boolean {
  return Boolean(process.env.TON_TREASURY_MNEMONIC?.trim());
}

function treasuryWords(): string[] {
  const raw = process.env.TON_TREASURY_MNEMONIC?.trim().replace(/^["']|["']$/g, "") ?? "";
  return raw.toLowerCase().split(/[\s,]+/).filter(Boolean);
}

async function multichainKey(words: string[]): Promise<TonKey> {
  const seed = pbkdf2Sync(words.join(" ").normalize("NFKD"), "mnemonic", 2048, 64, "sha512");
  const secret = await deriveEd25519Path(seed, [44, 607, 0]);
  const pair = keyPairFromSeed(secret);
  return { publicKey: Buffer.from(pair.publicKey), secretKey: Buffer.from(pair.secretKey) };
}

type ResolvedTreasury = {
  key: TonKey;
  address: string;
  version: "v4" | "w5";
};

const treasuryCache = globalThis as unknown as {
  callDuelTonTreasury?: { fingerprint: string; at: number; resolved: ResolvedTreasury };
};

async function treasuryCandidates(words: string[]): Promise<ResolvedTreasury[]> {
  const keys: TonKey[] = [];
  if (words.length >= 24) {
    const ton = await mnemonicToPrivateKey(words);
    keys.push({ publicKey: Buffer.from(ton.publicKey), secretKey: Buffer.from(ton.secretKey) });
  }
  keys.push(await multichainKey(words));
  const candidates: ResolvedTreasury[] = [];
  for (const key of keys) {
    candidates.push({ key, version: "w5", address: walletAddress(tonTreasuryWallet(key.publicKey)) });
    candidates.push({ key, version: "v4", address: walletAddress(tonWallet(key.publicKey)) });
  }
  return candidates;
}

async function resolveTonTreasury(): Promise<ResolvedTreasury | null> {
  const words = treasuryWords();
  if (words.length < 12) return null;
  const fingerprint = createHash("sha256").update(words.join(" ")).digest("hex");
  const cached = treasuryCache.callDuelTonTreasury;
  if (cached && cached.fingerprint === fingerprint && Date.now() - cached.at < 30_000) return cached.resolved;

  const candidates = await treasuryCandidates(words);
  let best: ResolvedTreasury | null = null;
  let bestBalance = BigInt(-1);
  let lookedUp = false;
  for (const candidate of candidates) {
    try {
      const balance = await withTonRetry(() => client().getBalance(Address.parse(candidate.address)));
      lookedUp = true;
      if (balance > bestBalance) {
        best = candidate;
        bestBalance = balance;
      }
    } catch {
      // Try the other addresses this recovery phrase can open.
    }
  }
  const resolved = bestBalance >= FEE_RESERVE && best ? best : candidates[0];
  if (!resolved) return null;
  if (lookedUp) treasuryCache.callDuelTonTreasury = { fingerprint, at: Date.now(), resolved };
  return resolved;
}

export async function tonTreasuryKey(): Promise<TonKey | null> {
  const resolved = await resolveTonTreasury();
  return resolved?.key ?? null;
}

export function tonWallet(publicKey: Buffer) {
  return WalletContractV4.create({ workchain: 0, publicKey });
}

export function tonTreasuryWallet(publicKey: Buffer) {
  return WalletContractV5R1.create({ publicKey });
}

function walletAddress(wallet: { address: Address }) {
  return wallet.address.toString({ bounceable: false, urlSafe: true });
}

export function tonAddress(publicKey: Buffer): string {
  return walletAddress(tonWallet(publicKey));
}

export async function tonTreasuryAddress(): Promise<string | null> {
  const resolved = await resolveTonTreasury();
  return resolved?.address ?? null;
}

export function tonEarningsAddress(): string | null {
  const raw = process.env.TON_EARNINGS_ADDRESS?.trim();
  if (!raw) return null;
  try {
    return Address.parse(raw).toString({ bounceable: false, urlSafe: true });
  } catch {
    return null;
  }
}

export async function newTonDepositKey(): Promise<TonKey & { address: string }> {
  const mnemonic = await mnemonicNew(24);
  const keys = await mnemonicToPrivateKey(mnemonic);
  const publicKey = Buffer.from(keys.publicKey);
  return { publicKey, secretKey: Buffer.from(keys.secretKey), address: tonAddress(publicKey) };
}

export function tonKeyFromSecret(secretKey: Uint8Array): TonKey {
  const secret = Buffer.from(secretKey);
  const pair = keyPairFromSeed(secret.subarray(0, 32));
  return { publicKey: Buffer.from(pair.publicKey), secretKey: Buffer.from(pair.secretKey) };
}

export function packTonSecret(key: TonKey): Uint8Array {
  return new Uint8Array(key.secretKey);
}

export async function tonUsdPrice(): Promise<number | null> {
  const cached = priceCache.tonUsd;
  if (cached && Date.now() - cached.at < 60_000) return cached.price;
  try {
    const response = await fetch("https://tonapi.io/v2/rates?tokens=ton&currencies=usd", { cache: "no-store" });
    if (!response.ok) return cached?.price ?? null;
    const body = (await response.json()) as { rates?: { TON?: { prices?: { USD?: number } } } };
    const price = body.rates?.TON?.prices?.USD;
    if (!price || !Number.isFinite(price) || price <= 0) return cached?.price ?? null;
    priceCache.tonUsd = { price, at: Date.now() };
    return price;
  } catch {
    return cached?.price ?? null;
  }
}

export function usdToNano(usd: number, price: number): bigint {
  const nano = BigInt(Math.round((usd / price) * 1_000_000_000));
  return nano > BigInt(0) ? nano : BigInt(1);
}

export function nanoToTon(nano: bigint | number | string): number {
  return Number(nano) / 1_000_000_000;
}

export function formatTonAmount(nano: bigint | number | string): string {
  const value = typeof nano === "bigint" ? nano : BigInt(Math.round(Number(nano)));
  const whole = value / BigInt(1_000_000_000);
  const fraction = (value % BigInt(1_000_000_000)).toString().padStart(9, "0").replace(/0+$/, "");
  return `${fraction ? `${whole}.${fraction}` : whole.toString()} TON`;
}

export function sameTonAddress(left: string, right: string): boolean {
  try {
    return Address.parse(left).toRawString() === Address.parse(right).toRawString();
  } catch {
    return false;
  }
}

export function tonPayUrl(address: string, nano: bigint, comment: string): string {
  const params = new URLSearchParams({ amount: nano.toString(), text: comment });
  return `ton://transfer/${address}?${params.toString()}`;
}

function commentCell(comment: string) {
  return beginCell().storeUint(0, 32).storeStringTail(comment).endCell();
}

const DUST_NANO = toNano("0.01");

export async function readTonIncoming(address: string, notBefore: Date): Promise<{ signature: string; payer: string; nano: bigint } | null> {
  const parsed = Address.parse(address);
  const txs = await tonTransactions(parsed, 20);
  let total = BigInt(0);
  let best = BigInt(0);
  let payer = "";
  let signature = "";
  let latest = 0;
  for (const tx of txs) {
    const created = tx.now * 1000;
    if (created + 60_000 < notBefore.getTime()) continue;
    const message = tx.inMessage;
    if (!message || message.info.type !== "internal" || message.info.bounced) continue;
    const value = message.info.value.coins;
    if (value <= BigInt(0)) continue;
    total += value;
    const src = message.info.src.toString({ bounceable: false, urlSafe: true });
    if (value > best) {
      best = value;
      payer = src;
    }
    if (tx.now >= latest) {
      latest = tx.now;
      signature = tx.hash().toString("hex");
    }
  }
  if (total < DUST_NANO || !payer || !signature) return null;
  return { signature, payer, nano: total };
}

export async function readTonDeposit(address: string, expectedNano: bigint, notBefore: Date): Promise<{ signature: string; payer: string; nano: bigint } | null> {
  const incoming = await readTonIncoming(address, notBefore);
  if (!incoming || incoming.nano < expectedNano) return null;
  return incoming;
}

async function sendFromKey(
  key: TonKey,
  to: string,
  nano: bigint,
  comment: string,
  reserve: bigint,
  contract: ReturnType<typeof tonWallet> | ReturnType<typeof tonTreasuryWallet> = tonWallet(key.publicKey),
): Promise<string | null> {
  const api = client();
  const wallet = api.open(contract);
  const balance = await withTonRetry(() => api.getBalance(wallet.address));
  if (balance <= reserve) return null;
  const send = nano > BigInt(0) ? nano : balance - reserve;
  if (send <= BigInt(0) || balance < send + reserve) {
    throw new Error("The TON wallet does not have enough balance for this transfer.");
  }
  const seqno = await wallet.getSeqno();
  await wallet.sendTransfer({
    seqno,
    secretKey: key.secretKey,
    sendMode: SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS,
    messages: [
      internal({
        to: Address.parse(to),
        value: send,
        bounce: false,
        body: commentCell(comment),
      }),
    ],
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if ((await wallet.getSeqno()) > seqno) {
      const txs = await api.getTransactions(wallet.address, { limit: 5 });
      const hash = txs[0]?.hash().toString("hex");
      if (hash) return hash;
    }
  }
  throw new Error("The TON transfer was sent, but confirmation timed out.");
}

export async function sweepTonDeposit(secretKey: Uint8Array, comment: string): Promise<string | null> {
  const treasury = await tonTreasuryAddress();
  if (!treasury) throw new Error("TON treasury is not configured.");
  return sendFromKey(tonKeyFromSecret(secretKey), treasury, BigInt(0), comment, FEE_RESERVE);
}

export async function refundTonDeposit(secretKey: Uint8Array, payer: string, nano: bigint, comment: string): Promise<string> {
  const signature = await sendFromKey(tonKeyFromSecret(secretKey), payer, nano, comment, FEE_RESERVE);
  if (!signature) throw new Error("The deposit wallet has no TON to refund.");
  return signature;
}

export async function sendTonFromTreasury(to: string, nano: bigint, comment: string): Promise<string> {
  const resolved = await resolveTonTreasury();
  if (!resolved) throw new Error("TON treasury is not configured.");
  const contract = resolved.version === "w5" ? tonTreasuryWallet(resolved.key.publicKey) : tonWallet(resolved.key.publicKey);
  const signature = await sendFromKey(resolved.key, to, nano, comment, FEE_RESERVE, contract);
  if (!signature) throw new Error("The TON treasury needs more TON to pay this duel.");
  return signature;
}

export async function findTonTransfer(input: {
  to: string;
  nano: bigint;
  comment: string;
  notBefore: Date;
}): Promise<string | null> {
  const treasury = await tonTreasuryAddress();
  if (!treasury) return null;
  const treasuryAddress = Address.parse(treasury);
  const txs = await tonTransactions(treasuryAddress, 30);
  for (const tx of txs) {
    if (tx.now * 1000 + 60_000 < input.notBefore.getTime()) continue;
    for (const message of tx.outMessages.values()) {
      if (message.info.type !== "internal") continue;
      if (message.info.dest.toString({ bounceable: false, urlSafe: true }) !== Address.parse(input.to).toString({ bounceable: false, urlSafe: true })) continue;
      if (message.info.value.coins < input.nano) continue;
      const body = message.body.beginParse();
      const comment = body.remainingBits >= 32 && body.loadUint(32) === 0 ? body.loadStringTail() : "";
      if (comment !== input.comment) continue;
      return tx.hash().toString("hex");
    }
  }
  return null;
}

export async function ensureTonTreasury(): Promise<string | null> {
  if (!tonTreasuryConfigured()) return "Paid duels are not open yet. Practice and free duels still are.";
  const address = await tonTreasuryAddress();
  if (!address) return "Paid duels are not open yet. Practice and free duels still are.";
  try {
    const balance = await withTonRetry(() => client().getBalance(Address.parse(address)));
    if (balance < FEE_RESERVE) return "The TON treasury needs a little TON for network fees.";
  } catch {
    return "TON is unavailable. Try a ranked duel again shortly.";
  }
  return null;
}
