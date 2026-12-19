import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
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

export function tokensMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
