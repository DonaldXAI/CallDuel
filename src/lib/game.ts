import { createHmac } from "node:crypto";
import { MISS_PENALTY_MS, TARGET_COUNT } from "@/lib/cherry";

export type Target = { x: number; y: number };

export const TARGETS_PER_WAVE = 3;
export const TARGET_WAVES = TARGET_COUNT;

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

export function waveTargets(seed: string, wave: number): Target[] {
  const placed: Target[] = [];
  for (let slot = 0; slot < TARGETS_PER_WAVE; slot += 1) {
    let chosen: Target | null = null;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const digest = createHmac("sha256", seed).update(`wave:${wave}:${slot}:${attempt}`).digest();
      const candidate = {
        x: 12 + (digest.readUInt32BE(0) / 0x1_0000_0000) * 76,
        y: 14 + (digest.readUInt32BE(4) / 0x1_0000_0000) * 72,
      };
      if (placed.every((target) => Math.hypot(target.x - candidate.x, target.y - candidate.y) >= 24)) {
        chosen = candidate;
        break;
      }
    }
    placed.push(chosen ?? { x: 20 + slot * 28, y: 28 + slot * 18 });
  }
  return placed;
}

export function hitSlot(seed: string, wave: number, mask: number, x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
  const targets = waveTargets(seed, wave);
  let best = -1;
  let bestDistance = 9;
  targets.forEach((target, slot) => {
    if ((mask & (1 << slot)) !== 0) return;
    const distance = Math.hypot(x - target.x, y - target.y);
    if (distance <= bestDistance) {
      best = slot;
      bestDistance = distance;
    }
  });
  return best;
}

export function playerSeed(seed: string, userKey: string): string {
  return `${seed}:${userKey}`;
}

export type Tap = { index: number; x: number; y: number; t: number };

export const MIN_HIT_GAP_MS = 70;
export const MAX_RUN_TAPS = 150;
export const POST_FETCH_MIN_MS = 90;
export const TARGET_FLOOR_MS = 180;
export const MIN_RUN_MS = TARGET_COUNT * (TARGET_FLOOR_MS + POST_FETCH_MIN_MS + MIN_HIT_GAP_MS * 2);

export function reactionsLookAutomated(reactions: number[]): boolean {
  if (reactions.length < TARGET_COUNT * TARGETS_PER_WAVE) return true;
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

export type WaveState = { wave: number; mask: number };

export function readWaveState(raw: string | null | undefined): WaveState {
  if (!raw) return { wave: 0, mask: 0 };
  try {
    const parsed = JSON.parse(raw) as { wave?: number; mask?: number };
    const wave = Number.isInteger(parsed.wave) && (parsed.wave ?? 0) >= 0 ? parsed.wave ?? 0 : 0;
    const mask = Number.isInteger(parsed.mask) ? (parsed.mask ?? 0) & 7 : 0;
    return { wave, mask };
  } catch {
    return { wave: 0, mask: 0 };
  }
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
