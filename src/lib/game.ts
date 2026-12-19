import { MISS_PENALTY_MS, TARGET_COUNT } from "@/lib/cherry";

export type Target = { x: number; y: number };

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let t = seed;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function targetsForSeed(seed: string, count = TARGET_COUNT): Target[] {
  const rand = mulberry32(hashSeed(seed));
  return Array.from({ length: count }, () => ({
    x: 10 + rand() * 80,
    y: 12 + rand() * 76,
  }));
}

export type Tap = { index: number; x: number; y: number; t: number };

export const MIN_HIT_GAP_MS = 140;
export const MAX_RUN_TAPS = 60;
export const POST_FETCH_MIN_MS = 200;

export function reactionsLookAutomated(reactions: number[]): boolean {
  if (reactions.length < TARGET_COUNT) return true;
  const mean = reactions.reduce((sum, value) => sum + value, 0) / reactions.length;
  const variance = reactions.reduce((sum, value) => sum + (value - mean) ** 2, 0) / reactions.length;
  const sorted = [...reactions].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? mean;
  const tight = reactions.every((value) => Math.abs(value - median) <= 35);
  return Math.sqrt(variance) < 12 && tight && mean < 260;
}

export function targetHit(seed: string, hits: number, x: number, y: number): boolean {
  const target = targetsForSeed(seed)[hits];
  if (!target || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  return Math.hypot(x - target.x, y - target.y) <= 9;
}

export function reactionFloorMs(seed: string, hits: number): number {
  const targets = targetsForSeed(seed);
  const next = targets[hits];
  if (!next) return 180;
  const prev = hits === 0 ? { x: 50, y: 50 } : targets[hits - 1];
  const distance = Math.hypot(next.x - prev.x, next.y - prev.y);
  return Math.round(280 + distance * 2.8);
}

export function scoreRun(seed: string, taps: Tap[], serverElapsedMs: number): { ok: true; ms: number } | { ok: false; error: string } {
  if (!Array.isArray(taps) || taps.length < TARGET_COUNT) {
    return { ok: false, error: "The run is incomplete." };
  }
  if (!Number.isFinite(serverElapsedMs) || serverElapsedMs < TARGET_COUNT * 120 || serverElapsedMs > 125_000) {
    return { ok: false, error: "The run time is not plausible." };
  }
  const targets = targetsForSeed(seed);
  let misses = 0;
  let hits = 0;
  let lastT = 0;
  for (const tap of taps) {
    if (!tap || typeof tap.index !== "number" || !Number.isFinite(tap.t) || !Number.isFinite(tap.x) || !Number.isFinite(tap.y) || tap.t < lastT) {
      return { ok: false, error: "The tap log is out of order." };
    }
    lastT = tap.t;
    if (tap.index !== hits) {
      misses += 1;
      continue;
    }
    const target = targets[hits];
    const dx = tap.x - target.x;
    const dy = tap.y - target.y;
    if (Math.hypot(dx, dy) > 9) {
      misses += 1;
      continue;
    }
    hits += 1;
    if (hits === TARGET_COUNT) break;
  }
  if (hits < TARGET_COUNT) return { ok: false, error: "Not every target was hit." };
  if (lastT > serverElapsedMs + 3_000) {
    return { ok: false, error: "The run finished before the server clock allowed." };
  }
  const ms = Math.round(serverElapsedMs + misses * MISS_PENALTY_MS);
  return { ok: true, ms };
}
