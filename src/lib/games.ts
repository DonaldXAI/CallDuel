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
    tagline: "Clear three targets at a time. Ten clean groups wins. A miss resets to 0.",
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
    tagline: "Memorize the lit tiles. Lowest adjusted time wins.",
    scoreLabel: "ms adj.",
    lowerIsBetter: true,
    enabled: true,
  },
  stroop: {
    id: "stroop",
    label: "Stroop Reflex",
    shortLabel: "Stroop",
    tagline: "Tap the ink color, not the word. Lowest adjusted time wins.",
    scoreLabel: "ms adj.",
    lowerIsBetter: true,
    enabled: true,
  },
  math_blitz: {
    id: "math_blitz",
    label: "Quick Math Blitz",
    shortLabel: "Math",
    tagline: "Ten quick questions. Lowest adjusted time wins.",
    scoreLabel: "ms adj.",
    lowerIsBetter: true,
    enabled: true,
  },
  sequence: {
    id: "sequence",
    label: "Sequence Echo",
    shortLabel: "Echo",
    tagline: "Repeat the neon pads. Lowest adjusted time wins.",
    scoreLabel: "ms adj.",
    lowerIsBetter: true,
    enabled: true,
  },
  odd_one_out: {
    id: "odd_one_out",
    label: "Odd One Out",
    shortLabel: "Odd",
    tagline: "Find the tile that does not match. Lowest adjusted time wins.",
    scoreLabel: "ms adj.",
    lowerIsBetter: true,
    enabled: true,
  },
  lane_dodger: {
    id: "lane_dodger",
    label: "Dual-Lane Dodger",
    shortLabel: "Dodge",
    tagline: "Dodge the barriers for 30 seconds. Highest score wins.",
    scoreLabel: "pts",
    lowerIsBetter: false,
    enabled: true,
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
export const MIN_NUMBER_SPRINT_MS = 3_200;
export const SPRINT_TAP_GAP_MS = 70;
export const ANSWER_FLOOR_MS = 220;
export const MIN_STROOP_MS = 3_600;
export const MIN_MATH_MS = 3_000;
export const MIN_MEMORY_MS = 5_200;
export const MIN_ODD_MS = 3_600;
export const MIN_SEQUENCE_MS = 8_000;
export const LANE_GRACE_MS = 80;
export const REACTION_MIN_MS = 90;
export const REACTION_FAST_ROUNDS = 4;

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

export const MEMORY_ROUNDS = 4;
export const MEMORY_LIT = [4, 5, 6, 7] as const;
export const MEMORY_SHOW_MS = 1200;
export const MEMORY_PENALTY_MS = 1500;
export const MEMORY_MISS_LIMIT = 3;
export const STROOP_ROUNDS = 12;
export const STROOP_PENALTY_MS = 1500;
export const MATH_ROUNDS = 10;
export const MATH_PENALTY_MS = 2000;
export const STROOP_COLORS = ["LIME", "CYAN", "RED", "AMBER"] as const;
export type StroopColor = (typeof STROOP_COLORS)[number];

function shuffled(seed: string, size: number): number[] {
  const values = Array.from({ length: size }, (_, index) => index);
  const rand = randomFrom(seed);
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rand() * (index + 1));
    const current = values[index] ?? 0;
    values[index] = values[swap] ?? 0;
    values[swap] = current;
  }
  return values;
}

export function memoryPattern(seed: string, round: number): number[] {
  const count = MEMORY_LIT[round] ?? 4;
  return shuffled(`${seed}:memory:${round}`, 16).slice(0, count).sort((a, b) => a - b);
}

export function stroopRound(seed: string, round: number): { word: StroopColor; ink: StroopColor } {
  const rand = randomFrom(`${seed}:stroop:${round}`);
  const word = STROOP_COLORS[Math.floor(rand() * STROOP_COLORS.length)] ?? "LIME";
  const others = STROOP_COLORS.filter((color) => color !== word);
  const ink = others[Math.floor(rand() * others.length)] ?? "CYAN";
  return { word, ink };
}

export function mathQuestion(seed: string, round: number): { prompt: string; answer: number; choices: number[] } {
  const rand = randomFrom(`${seed}:math:${round}`);
  const kind = Math.floor(rand() * 3);
  let prompt = "";
  let answer = 0;
  if (kind === 0) {
    const left = 2 + Math.floor(rand() * 19);
    const right = 2 + Math.floor(rand() * 19);
    prompt = `${left} + ${right}`;
    answer = left + right;
  } else if (kind === 1) {
    const left = 6 + Math.floor(rand() * 25);
    const right = 1 + Math.floor(rand() * left);
    prompt = `${left} − ${right}`;
    answer = left - right;
  } else {
    const left = 2 + Math.floor(rand() * 11);
    const right = 2 + Math.floor(rand() * 11);
    prompt = `${left} × ${right}`;
    answer = left * right;
  }
  const choices = [answer];
  let offset = 1;
  while (choices.length < 3) {
    const candidate = answer + (offset % 2 === 0 ? offset : -offset);
    if (candidate >= 0 && !choices.includes(candidate)) choices.push(candidate);
    offset += 1;
  }
  const order = shuffled(`${seed}:math-choice:${round}`, 3);
  return { prompt, answer, choices: order.map((index) => choices[index] ?? answer) };
}

export const SEQUENCE_ROUNDS = 4;
export const SEQUENCE_LENGTHS = [3, 4, 5, 6] as const;
export const SEQUENCE_FLASH_MS = 380;
export const SEQUENCE_GAP_MS = 150;
export const SEQUENCE_PENALTY_MS = 1500;
export const SEQUENCE_MISS_LIMIT = 3;
export const SEQUENCE_PADS = 4;
export const ODD_ROUNDS = 8;
export const ODD_SIZES = [3, 3, 3, 4, 4, 4, 5, 5] as const;
export const ODD_PENALTY_MS = 1500;
export const ODD_FLOOR_MS = 400;
export const LANE_MS = 30_000;
export const LANE_SHIELDS = 3;
export const LANE_POINTS = 10;
export const LANE_TRAVEL_MS = 1400;

export type OddShape = "circle" | "diamond" | "square";
export type OddTile = { shape: OddShape; rotate: number; shade: number; scale: number };
export type LaneObstacle = { at: number; lane: number };

export function sequenceShowMs(length: number): number {
  if (length <= 0) return 0;
  return length * SEQUENCE_FLASH_MS + (length - 1) * SEQUENCE_GAP_MS;
}

export function sequencePads(seed: string, round: number): number[] {
  const length = SEQUENCE_LENGTHS[round] ?? 3;
  const rand = randomFrom(`${seed}:sequence:${round}`);
  return Array.from({ length }, () => Math.floor(rand() * SEQUENCE_PADS));
}

export function oddRound(seed: string, round: number): { size: number; odd: number; tiles: OddTile[] } {
  const size = ODD_SIZES[round] ?? 3;
  const count = size * size;
  const rand = randomFrom(`${seed}:odd:${round}`);
  const shapes: OddShape[] = ["circle", "diamond", "square"];
  const shape = shapes[Math.floor(rand() * shapes.length)] ?? "circle";
  const odd = Math.floor(rand() * count);
  const kind = Math.floor(rand() * 3);
  const tiles = Array.from({ length: count }, (_, index) => {
    const tile: OddTile = { shape, rotate: 0, shade: 0, scale: 1 };
    if (index !== odd) return tile;
    if (kind === 0) return { ...tile, rotate: 22 };
    if (kind === 1) return { ...tile, shade: 1 };
    return { ...tile, scale: 0.72 };
  });
  return { size, odd, tiles };
}

export function laneObstacles(seed: string): LaneObstacle[] {
  const rand = randomFrom(`${seed}:lane`);
  const obstacles: LaneObstacle[] = [];
  let at = 1100;
  while (at < LANE_MS - 280) {
    obstacles.push({ at, lane: Math.floor(rand() * 2) });
    const progress = at / LANE_MS;
    const gap = Math.round(900 - progress * 460);
    at += Math.max(420, gap);
  }
  return obstacles;
}

export function formatGameScore(ms: number | null | undefined, scoreLabel: string): string {
  if (ms === null || ms === undefined) return "—";
  if (scoreLabel.includes("adj")) return `${(ms / 1000).toFixed(2)}s adj.`;
  if (scoreLabel === "pts") return `${ms} pts`;
  return `${ms} ${scoreLabel}`;
}
