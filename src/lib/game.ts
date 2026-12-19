import { createHmac } from "node:crypto";
import { MISS_PENALTY_MS, TARGET_COUNT } from "@/lib/cherry";

export type Target = { x: number; y: number };

export function targetsForSeed(seed: string, count = TARGET_COUNT): Target[] {
  return Array.from({ length: count }, (_, index) => {
    const digest = createHmac("sha256", seed).update(`target:${index}`).digest();
    const xUnit = digest.readUInt32BE(0) / 0x1_0000_0000;
    const yUnit = digest.readUInt32BE(4) / 0x1_0000_0000;
    return {
      x: 10 + xUnit * 80,
      y: 12 + yUnit * 76,
    };
  });
}

export function playerSeed(seed: string, userKey: string): string {
  return `${seed}:${userKey}`;
}

export type Tap = { index: number; x: number; y: number; t: number };

export const MIN_HIT_GAP_MS = 140;
export const MAX_RUN_TAPS = 60;
export const POST_FETCH_MIN_MS = 200;
export const TARGET_FLOOR_MS = 420;
export const MIN_RUN_MS = TARGET_COUNT * (TARGET_FLOOR_MS + POST_FETCH_MIN_MS);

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
  void seed;
  void hits;
  return TARGET_FLOOR_MS;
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
