import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { sql } from "@/lib/db";
import { bearer } from "@/lib/http";

export type SessionUser = {
  userKey: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  wallet: string | null;
  paymentWallet: string | null;
  launchToken: string | null;
  wins: number;
  losses: number;
  bestMs: number | null;
  guest: boolean;
  ageAttestedAt: string | null;
};

const secretCache = globalThis as unknown as { sessionSecret?: Promise<string> };

export async function sessionSecret(): Promise<string> {
  return secret();
}

async function secret(): Promise<string> {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  secretCache.sessionSecret ??= loadOrCreateSecret();
  return secretCache.sessionSecret;
}

async function loadOrCreateSecret(): Promise<string> {
  const existing = await sql<{ value: string }>("select value from app_secrets where name = $1", ["session"]);
  if (existing[0]?.value) return existing[0].value;
  const value = randomBytes(32).toString("hex");
  await sql(
    "insert into app_secrets (name, value) values ($1, $2) on conflict (name) do nothing",
    ["session", value],
  );
  const stored = await sql<{ value: string }>("select value from app_secrets where name = $1", ["session"]);
  return stored[0]?.value ?? value;
}

export async function hashToken(token: string): Promise<string> {
  return createHash("sha256").update(`${await secret()}:${token}`).digest("hex");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function createSession(input: {
  userKey: string;
  wallet: string | null;
  paymentWallet: string | null;
  launchToken: string | null;
  launchExpiresAt: Date | null;
}): Promise<string> {
  const token = newSessionToken();
  const expires = new Date(Date.now() + 12 * 60 * 60 * 1000);
  await sql(
    `insert into sessions (token_hash, user_key, wallet, payment_wallet, launch_token, launch_expires_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      await hashToken(token),
      input.userKey,
      input.wallet,
      input.paymentWallet,
      input.launchToken,
      input.launchExpiresAt,
      expires,
    ],
  );
  return token;
}

export async function readSession(request: Request): Promise<SessionUser | null> {
  const token = bearer(request);
  if (!token) return null;
  const rows = await sql<{
    user_key: string;
    display_name: string;
    handle: string | null;
    avatar_url: string | null;
    wallet: string | null;
    payment_wallet: string | null;
    launch_token: string | null;
    wins: number;
    losses: number;
    best_ms: number | null;
    age_attested_at: string | null;
  }>(
    `select s.user_key, u.display_name, u.handle, u.avatar_url, s.wallet, s.payment_wallet, s.launch_token,
            u.wins, u.losses, u.best_ms, u.age_attested_at
       from sessions s
       join users u on u.user_key = s.user_key
      where s.token_hash = $1 and s.expires_at > now()`,
    [await hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    userKey: row.user_key,
    displayName: row.display_name,
    handle: row.handle,
    avatarUrl: row.avatar_url,
    wallet: row.wallet,
    paymentWallet: row.payment_wallet,
    launchToken: row.launch_token,
    wins: Number(row.wins),
    losses: Number(row.losses),
    bestMs: row.best_ms === null ? null : Number(row.best_ms),
    guest: row.user_key.startsWith("guest:"),
    ageAttestedAt: row.age_attested_at,
  };
}

export function ageAttested(user: SessionUser): boolean {
  if (!user.ageAttestedAt) return false;
  return Date.now() - new Date(user.ageAttestedAt).getTime() < 24 * 60 * 60 * 1000;
}

export async function hashNetwork(address: string): Promise<string> {
  return createHash("sha256").update(`${await secret()}:net:${address}`).digest("hex");
}

export async function walletChallenge(userKey: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 300;
  const nonce = randomBytes(8).toString("hex");
  const body = `CallDuel wallet connect\nuser:${userKey}\nexp:${exp}\nnonce:${nonce}`;
  const mac = createHmac("sha256", await secret()).update(body).digest("hex");
  return `${body}\nmac:${mac}`;
}

export async function walletChallengeValid(userKey: string, message: string): Promise<boolean> {
  const lines = message.split("\n");
  if (lines.length !== 5 || lines[0] !== "CallDuel wallet connect") return false;
  const user = lines[1]?.startsWith("user:") ? lines[1].slice(5) : "";
  const exp = Number(lines[2]?.startsWith("exp:") ? lines[2].slice(4) : NaN);
  const mac = lines[4]?.startsWith("mac:") ? lines[4].slice(4) : "";
  if (user !== userKey || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const body = lines.slice(0, 4).join("\n");
  const expected = createHmac("sha256", await secret()).update(body).digest("hex");
  const left = Buffer.from(expected, "hex");
  const right = Buffer.from(mac, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function walletSignatureValid(wallet: string, message: string, signatureBase64: string): boolean {
  try {
    const owner = new PublicKey(wallet);
    const signature = Buffer.from(signatureBase64, "base64");
    if (signature.length !== 64) return false;
    const key = createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(owner.toBytes())]),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(message, "utf8"), key, signature);
  } catch {
    return false;
  }
}

export async function attachTelegramWallet(request: Request, wallet: string): Promise<boolean> {
  const token = bearer(request);
  if (!token) return false;
  const updated = await sql<{ token_hash: string }>(
    `update sessions set wallet = $2, payment_wallet = $2
      where token_hash = $1 and expires_at > now() and user_key like 'tg:%'
      returning token_hash`,
    [await hashToken(token), wallet],
  );
  if (!updated[0]) return false;
  await sql(`update users set wallet = $2, updated_at = now() where user_key = (select user_key from sessions where token_hash = $1)`, [
    await hashToken(token),
    wallet,
  ]);
  return true;
}

export function tokensMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
