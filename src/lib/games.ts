export const GAME_TYPES = [
  "targets",
  "reaction",
  "number_sprint",
  "stop_timer",
  "memory_grid",
  "stroop",
  "math_blitz",
  "sequence",
  "odd_one_out",
  "lane_dodger",
] as const;

export type GameType = (typeof GAME_TYPES)[number];

export type GameMeta = {
  id: GameType;
  label: string;
  shortLabel: string;
  tagline: string;
  scoreLabel: string;
  lowerIsBetter: boolean;
  enabled: boolean;
};

export const GAMES: Record<GameType, GameMeta> = {
  targets: {
    id: "targets",
    label: "Target Duel",
    shortLabel: "Targets",
    tagline: "Clear ten targets. The faster clean run wins.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: true,
  },
  reaction: {
    id: "reaction",
    label: "Speed Reaction",
    shortLabel: "Reaction",
    tagline: "Five quick draws. Lowest average wins.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: true,
  },
  number_sprint: {
    id: "number_sprint",
    label: "Number Sprint",
    shortLabel: "Sprint",
    tagline: "Tap 1 to 25 in order. Fastest time wins.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: true,
  },
  stop_timer: {
    id: "stop_timer",
    label: "Stop the Timer",
    shortLabel: "Timer",
    tagline: "Stop on the target time. Closest total wins.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: true,
  },
  memory_grid: {
    id: "memory_grid",
    label: "Memory Matrix",
    shortLabel: "Memory",
    tagline: "Coming in Batch 2.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: false,
  },
  stroop: {
    id: "stroop",
    label: "Stroop Reflex",
    shortLabel: "Stroop",
    tagline: "Coming in Batch 2.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: false,
  },
  math_blitz: {
    id: "math_blitz",
    label: "Quick Math Blitz",
    shortLabel: "Math",
    tagline: "Coming in Batch 2.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: false,
  },
  sequence: {
    id: "sequence",
    label: "Sequence Echo",
    shortLabel: "Echo",
    tagline: "Coming in Batch 3.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: false,
  },
  odd_one_out: {
    id: "odd_one_out",
    label: "Odd One Out",
    shortLabel: "Odd",
    tagline: "Coming in Batch 3.",
    scoreLabel: "ms",
    lowerIsBetter: true,
    enabled: false,
  },
  lane_dodger: {
    id: "lane_dodger",
    label: "Dual-Lane Dodger",
    shortLabel: "Dodge",
    tagline: "Coming in Batch 3.",
    scoreLabel: "ms",
    lowerIsBetter: false,
    enabled: false,
  },
};

export const ACTIVE_GAMES = GAME_TYPES.filter((id) => GAMES[id].enabled);

export function isGameType(value: unknown): value is GameType {
  return typeof value === "string" && (GAME_TYPES as readonly string[]).includes(value);
}

export function parseGameType(value: unknown, fallback: GameType = "targets"): GameType | null {
  if (value === undefined || value === null || value === "") return fallback;
  if (!isGameType(value) || !GAMES[value].enabled) return null;
  return value;
}

export function gameMeta(value: string | null | undefined): GameMeta {
  return isGameType(value) ? GAMES[value] : GAMES.targets;
}

export function compareGameScores(gameType: string | null | undefined, creatorMs: number, opponentMs: number): "creator" | "opponent" | "tie" {
  if (creatorMs === opponentMs) return "tie";
  const lower = gameMeta(gameType).lowerIsBetter;
  const creatorWins = lower ? creatorMs < opponentMs : creatorMs > opponentMs;
  return creatorWins ? "creator" : "opponent";
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomFrom(seed: string): () => number {
  let state = hashSeed(seed) || 1;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let next = Math.imul(state ^ (state >>> 15), 1 | state);
    next = (next + Math.imul(next ^ (next >>> 7), 61 | next)) ^ next;
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

export const REACTION_ROUNDS = 5;
export const REACTION_FALSE_START_MS = 500;
export const NUMBER_SPRINT_MAX = 25;
export const STOP_TIMER_ROUNDS = 3;
export const MIN_NUMBER_SPRINT_MS = 2_000;

export function reactionDelayMs(seed: string, round: number): number {
  const rand = randomFrom(`${seed}:reaction:${round}`);
  return 1200 + Math.floor(rand() * 2301);
}

export function numberSprintGrid(seed: string): number[] {
  const values = Array.from({ length: NUMBER_SPRINT_MAX }, (_, index) => index + 1);
  const rand = randomFrom(`${seed}:sprint`);
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rand() * (index + 1));
    const current = values[index] ?? 0;
    values[index] = values[swap] ?? 0;
    values[swap] = current;
  }
  return values;
}

export function stopTimerTargetMs(seed: string, round: number): number {
  const rand = randomFrom(`${seed}:timer:${round}`);
  return 4000 + Math.floor(rand() * 3501);
}
