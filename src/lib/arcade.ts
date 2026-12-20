import { sql } from "@/lib/db";
import {
  MATH_PENALTY_MS,
  MATH_ROUNDS,
  MEMORY_MISS_LIMIT,
  MEMORY_PENALTY_MS,
  MEMORY_ROUNDS,
  MEMORY_SHOW_MS,
  ANSWER_FLOOR_MS,
  LANE_GRACE_MS,
  LANE_TRAVEL_MS,
  MIN_MATH_MS,
  MIN_MEMORY_MS,
  MIN_NUMBER_SPRINT_MS,
  MIN_ODD_MS,
  MIN_SEQUENCE_MS,
  MIN_STROOP_MS,
  NUMBER_SPRINT_MAX,
  SPRINT_TAP_GAP_MS,
  REACTION_FALSE_START_MS,
  REACTION_FAST_ROUNDS,
  REACTION_MIN_MS,
  REACTION_ROUNDS,
  STOP_TIMER_ROUNDS,
  LANE_MS,
  LANE_POINTS,
  LANE_SHIELDS,
  ODD_FLOOR_MS,
  ODD_PENALTY_MS,
  ODD_ROUNDS,
  SEQUENCE_MISS_LIMIT,
  SEQUENCE_PADS,
  SEQUENCE_PENALTY_MS,
  SEQUENCE_ROUNDS,
  STROOP_COLORS,
  STROOP_PENALTY_MS,
  STROOP_ROUNDS,
  gameMeta,
  laneObstacles,
  mathQuestion,
  memoryPattern,
  numberSprintGrid,
  oddRound,
  reactionDelayMs,
  sequencePads,
  sequenceShowMs,
  stopTimerTargetMs,
  stroopRound,
  type LaneObstacle,
  type OddTile,
} from "@/lib/games";
import { getDuel, startRun, submitScore, type DuelRow } from "@/lib/duels";
import type { SessionUser } from "@/lib/session";

type ReactionState = { round: number; scores: number[]; goAt: number };
type SprintState = { next: number; lastTapAt?: number };
type TimerState = { round: number; deltas: number[]; roundStartedAt: number };
type MemoryState = { round: number; showUntil: number; found: number[]; misses: number; penaltyMs: number };
type StroopState = { round: number; penaltyMs: number; openAt?: number };
type MathState = { round: number; penaltyMs: number; openAt?: number };
type SequenceState = { round: number; step: number; misses: number; penaltyMs: number; showUntil: number };
type OddState = { round: number; penaltyMs: number; openAt: number };
type LaneMove = { at: number; lane: number };
type LaneState = { lane: number; shields: number; score: number; resolved: number; moves: LaneMove[] };

export type PlayView = {
  gameType: string;
  seed: string;
  round: number;
  delayMs: number;
  targetMs: number;
  next: number;
  grid: number[];
  scores: number[];
  done: boolean;
  score: number | null;
  pattern?: number[];
  found?: number[];
  misses?: number;
  penaltyMs?: number;
  word?: string;
  ink?: string;
  prompt?: string;
  choices?: number[];
  pads?: number[];
  step?: number;
  tiles?: OddTile[];
  size?: number;
  shields?: number;
  lane?: number;
  points?: number;
  elapsedMs?: number;
  durationMs?: number;
  obstacles?: LaneObstacle[];
  hit?: boolean;
  go?: boolean;
};

function playColumn(duel: DuelRow, userKey: string): "creator_play" | "opponent_play" | null {
  if (duel.creator_key === userKey) return "creator_play";
  if (duel.opponent_key === userKey) return "opponent_play";
  return null;
}

function readPlay(duel: DuelRow, userKey: string): string | null {
  return duel.creator_key === userKey ? duel.creator_play : duel.opponent_key === userKey ? duel.opponent_play : null;
}

function startedAt(duel: DuelRow, userKey: string): string | null {
  return duel.creator_key === userKey ? duel.creator_started_at : duel.opponent_key === userKey ? duel.opponent_started_at : null;
}

async function savePlay(duel: DuelRow, userKey: string, previous: string | null, next: string) {
  const column = playColumn(duel, userKey);
  if (!column) return false;
  const saved = await sql<DuelRow>(
    `update duels set ${column} = $2, updated_at = now()
      where id = $1 and ${column} is not distinct from $3
      returning *`,
    [duel.id, next, previous],
  );
  return Boolean(saved[0]);
}

function reactionView(seed: string, state: ReactionState, done = false, score: number | null = null): PlayView {
  void seed;
  return {
    gameType: "reaction",
    seed: "",
    round: state.round,
    delayMs: 0,
    targetMs: 0,
    next: 0,
    grid: [],
    scores: state.scores,
    done,
    score,
    go: !done && Date.now() >= state.goAt,
  };
}

function sprintView(seed: string, state: SprintState, done = false, score: number | null = null): PlayView {
  return {
    gameType: "number_sprint",
    seed: "",
    round: 0,
    delayMs: 0,
    targetMs: 0,
    next: state.next,
    grid: numberSprintGrid(seed),
    scores: [],
    done,
    score,
  };
}

function timerView(seed: string, state: TimerState, done = false, score: number | null = null): PlayView {
  return {
    gameType: "stop_timer",
    seed: "",
    round: state.round,
    delayMs: 0,
    targetMs: stopTimerTargetMs(seed, state.round),
    next: 0,
    grid: [],
    scores: state.deltas,
    done,
    score,
  };
}

function elapsedMs(duel: DuelRow, userKey: string): number {
  const started = startedAt(duel, userKey);
  return started ? Date.now() - new Date(started).getTime() : 0;
}

function finishFloor(gameType: string): number {
  if (gameType === "stroop") return MIN_STROOP_MS;
  if (gameType === "math_blitz") return MIN_MATH_MS;
  if (gameType === "memory_grid") return MIN_MEMORY_MS;
  if (gameType === "sequence") return MIN_SEQUENCE_MS;
  if (gameType === "odd_one_out") return MIN_ODD_MS;
  if (gameType === "number_sprint") return MIN_NUMBER_SPRINT_MS;
  return 0;
}

async function finishArcade(duel: DuelRow, user: SessionUser, score: number) {
  const floor = finishFloor(duel.game_type || "targets");
  if (floor > 0 && elapsedMs(duel, user.userKey) < floor) {
    return { error: "The run finished faster than the server timing allows." };
  }
  const finished = await submitScore(duel.id, user, score);
  if ("error" in finished && finished.error) return { error: finished.error };
  return { done: true, score, duel: finished.duel ?? null };
}

export async function startArcade(id: string, user: SessionUser) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  const gameType = duel.game_type || "targets";
  if (gameType === "targets") return startRun(id, user);
  if (!gameMeta(gameType).enabled) return { error: "That game is not open yet." };
  if (duel.status !== "live" && duel.status !== "practice") return { error: "This duel is not in play." };
  const column = playColumn(duel, user.userKey);
  if (!column) return { error: "You are not in this duel." };
  const already = duel.creator_key === user.userKey ? duel.creator_ms : duel.opponent_ms;
  if (already !== null) return { error: "This run is already scored." };

  const startedColumn = duel.creator_key === user.userKey ? "creator_started_at" : "opponent_started_at";
  await sql(
    `update duels set ${startedColumn} = coalesce(${startedColumn}, now()), updated_at = now() where id = $1`,
    [id],
  );
  const fresh = await getDuel(id);
  if (!fresh) return { error: "The run could not be started." };
  const previous = readPlay(fresh, user.userKey);
  if (previous) {
    return { play: viewFromState(fresh, user.userKey, previous) };
  }

  let state: string;
  if (gameType === "reaction") {
    const next: ReactionState = { round: 0, scores: [], goAt: Date.now() + reactionDelayMs(fresh.seed, 0) };
    state = JSON.stringify(next);
  } else if (gameType === "number_sprint") {
    state = JSON.stringify({ next: 1, lastTapAt: 0 } satisfies SprintState);
  } else if (gameType === "stop_timer") {
    const next: TimerState = { round: 0, deltas: [], roundStartedAt: Date.now() };
    state = JSON.stringify(next);
  } else if (gameType === "memory_grid") {
    const next: MemoryState = { round: 0, showUntil: Date.now() + MEMORY_SHOW_MS, found: [], misses: 0, penaltyMs: 0 };
    state = JSON.stringify(next);
  } else if (gameType === "stroop") {
    state = JSON.stringify({ round: 0, penaltyMs: 0, openAt: Date.now() } satisfies StroopState);
  } else if (gameType === "math_blitz") {
    state = JSON.stringify({ round: 0, penaltyMs: 0, openAt: Date.now() } satisfies MathState);
  } else if (gameType === "sequence") {
    const next: SequenceState = {
      round: 0,
      step: 0,
      misses: 0,
      penaltyMs: 0,
      showUntil: Date.now() + sequenceShowMs(sequencePads(fresh.seed, 0).length),
    };
    state = JSON.stringify(next);
  } else if (gameType === "odd_one_out") {
    state = JSON.stringify({ round: 0, penaltyMs: 0, openAt: Date.now() } satisfies OddState);
  } else if (gameType === "lane_dodger") {
    const next: LaneState = { lane: 0, shields: LANE_SHIELDS, score: 0, resolved: 0, moves: [{ at: 0, lane: 0 }] };
    state = JSON.stringify(next);
  } else {
    return { error: "That game is not open yet." };
  }
  const saved = await savePlay(fresh, user.userKey, null, state);
  if (!saved) {
    const again = await getDuel(id);
    const current = again ? readPlay(again, user.userKey) : null;
    if (!again || !current) return { error: "The run could not be started." };
    return { play: viewFromState(again, user.userKey, current) };
  }
  return { play: viewFromState(fresh, user.userKey, state) };
}

function viewFromState(duel: DuelRow, userKey: string, raw: string): PlayView {
  const gameType = duel.game_type || "targets";
  if (gameType === "reaction") return reactionView(duel.seed, JSON.parse(raw) as ReactionState);
  if (gameType === "number_sprint") return sprintView(duel.seed, JSON.parse(raw) as SprintState);
  if (gameType === "stop_timer") return timerView(duel.seed, JSON.parse(raw) as TimerState);
  if (gameType === "memory_grid") return memoryView(duel.seed, JSON.parse(raw) as MemoryState);
  if (gameType === "stroop") return stroopView(duel.seed, JSON.parse(raw) as StroopState);
  if (gameType === "math_blitz") return mathView(duel.seed, JSON.parse(raw) as MathState);
  if (gameType === "sequence") return sequenceView(duel.seed, JSON.parse(raw) as SequenceState);
  if (gameType === "odd_one_out") return oddView(duel.seed, JSON.parse(raw) as OddState);
  if (gameType === "lane_dodger") return laneView(duel, userKey, JSON.parse(raw) as LaneState);
  return mathView(duel.seed, JSON.parse(raw) as MathState);
}

function memoryView(seed: string, state: MemoryState, done = false, score: number | null = null): PlayView {
  return {
    gameType: "memory_grid",
    seed: "",
    round: state.round,
    delayMs: Math.max(0, state.showUntil - Date.now()),
    targetMs: 0,
    next: 0,
    grid: [],
    scores: [],
    done,
    score,
    pattern: Date.now() < state.showUntil && !done ? memoryPattern(seed, Math.min(state.round, MEMORY_ROUNDS - 1)) : [],
    found: state.found,
    misses: state.misses,
    penaltyMs: state.penaltyMs,
  };
}

function stroopView(seed: string, state: StroopState, done = false, score: number | null = null): PlayView {
  const round = stroopRound(seed, Math.min(state.round, STROOP_ROUNDS - 1));
  return {
    gameType: "stroop",
    seed: "",
    round: state.round,
    delayMs: 0,
    targetMs: 0,
    next: 0,
    grid: [],
    scores: [],
    done,
    score,
    penaltyMs: state.penaltyMs,
    word: round.word,
    ink: round.ink,
  };
}

function mathView(seed: string, state: MathState, done = false, score: number | null = null): PlayView {
  const question = mathQuestion(seed, Math.min(state.round, MATH_ROUNDS - 1));
  return {
    gameType: "math_blitz",
    seed: "",
    round: state.round,
    delayMs: 0,
    targetMs: 0,
    next: 0,
    grid: [],
    scores: [],
    done,
    score,
    penaltyMs: state.penaltyMs,
    prompt: question.prompt,
    choices: question.choices,
  };
}

function sequenceView(seed: string, state: SequenceState, done = false, score: number | null = null): PlayView {
  const showing = Date.now() < state.showUntil && !done;
  return {
    gameType: "sequence",
    seed: "",
    round: state.round,
    delayMs: Math.max(0, state.showUntil - Date.now()),
    targetMs: 0,
    next: 0,
    grid: [],
    scores: [],
    done,
    score,
    pads: showing ? sequencePads(seed, Math.min(state.round, SEQUENCE_ROUNDS - 1)) : [],
    step: state.step,
    misses: state.misses,
    penaltyMs: state.penaltyMs,
  };
}

function oddView(seed: string, state: OddState, done = false, score: number | null = null): PlayView {
  const round = oddRound(seed, Math.min(state.round, ODD_ROUNDS - 1));
  return {
    gameType: "odd_one_out",
    seed: "",
    round: state.round,
    delayMs: 0,
    targetMs: 0,
    next: 0,
    grid: [],
    scores: [],
    done,
    score,
    penaltyMs: state.penaltyMs,
    size: round.size,
    tiles: done ? [] : round.tiles,
  };
}

function laneElapsed(duel: DuelRow, userKey: string): number {
  const started = startedAt(duel, userKey);
  return started ? Math.max(0, Date.now() - new Date(started).getTime()) : 0;
}

function laneView(duel: DuelRow, userKey: string, state: LaneState, done = false, score: number | null = null, hit = false): PlayView {
  return {
    gameType: "lane_dodger",
    seed: "",
    round: 0,
    delayMs: 0,
    targetMs: 0,
    next: 0,
    grid: [],
    scores: [],
    done,
    score,
    shields: state.shields,
    lane: state.lane,
    points: state.score,
    elapsedMs: laneElapsed(duel, userKey),
    durationMs: LANE_MS,
    obstacles: visibleLaneObstacles(duel.seed, laneElapsed(duel, userKey)),
    hit,
  };
}

function visibleLaneObstacles(seed: string, elapsed: number): LaneObstacle[] {
  return laneObstacles(seed).filter((obstacle) => obstacle.at - elapsed <= LANE_TRAVEL_MS + 700 && obstacle.at >= elapsed - 250);
}

function rememberLaneMove(moves: LaneMove[], elapsed: number, lane: number): LaneMove[] {
  const next = [...moves, { at: elapsed, lane }];
  if (next.length <= 120) return next;
  const kept = next.slice(-100);
  let prior = 0;
  for (const move of next) {
    if (move.at < (kept[0]?.at ?? 0)) prior = move.lane;
    else break;
  }
  return [{ at: Math.max(0, (kept[0]?.at ?? 1) - 1), lane: prior }, ...kept];
}

function laneAt(state: LaneState, at: number): number {
  let lane = 0;
  for (const move of state.moves) {
    if (move.at <= at) lane = move.lane;
    else break;
  }
  return lane;
}

function resolveLane(seed: string, state: LaneState, elapsed: number, force = false): { state: LaneState; hit: boolean } {
  const obstacles = laneObstacles(seed);
  let next = state;
  let hit = false;
  const readyUntil = force ? elapsed : elapsed - LANE_GRACE_MS;
  while (next.resolved < obstacles.length && next.shields > 0) {
    const obstacle = obstacles[next.resolved];
    if (!obstacle || obstacle.at > readyUntil || obstacle.at > LANE_MS) break;
    const collided = laneAt(next, obstacle.at) === obstacle.lane;
    next = {
      ...next,
      resolved: next.resolved + 1,
      shields: collided ? next.shields - 1 : next.shields,
      score: collided ? next.score : next.score + LANE_POINTS,
    };
    if (collided) hit = true;
  }
  return { state: next, hit };
}

function adjustedScore(duel: DuelRow, userKey: string, penaltyMs: number): number {
  const started = startedAt(duel, userKey);
  const elapsed = started ? Date.now() - new Date(started).getTime() : 0;
  return Math.round(elapsed + penaltyMs);
}

export async function playArcade(id: string, user: SessionUser, body: { action?: string; value?: number }) {
  const duel = await getDuel(id);
  if (!duel) return { error: "Duel not found." };
  const gameType = duel.game_type || "targets";
  if (gameType === "targets") return { error: "This duel uses the target board." };
  if (duel.status !== "live" && duel.status !== "practice") return { error: "This duel is not in play." };
  if (!playColumn(duel, user.userKey)) return { error: "You are not in this duel." };
  const already = duel.creator_key === user.userKey ? duel.creator_ms : duel.opponent_ms;
  if (already !== null) return { error: "This run is already scored." };
  if (!startedAt(duel, user.userKey)) return { error: "Start the run before playing." };
  const previous = readPlay(duel, user.userKey);
  if (!previous) return { error: "Start the run before playing." };

  if (gameType === "reaction") return playReaction(duel, user, previous, body.action);
  if (gameType === "number_sprint") return playSprint(duel, user, previous, body.value);
  if (gameType === "stop_timer") return playTimer(duel, user, previous, body.action);
  if (gameType === "memory_grid") return playMemory(duel, user, previous, body.value);
  if (gameType === "stroop") return playStroop(duel, user, previous, body.value);
  if (gameType === "math_blitz") return playMath(duel, user, previous, body.value);
  if (gameType === "sequence") return playSequence(duel, user, previous, body.value);
  if (gameType === "odd_one_out") return playOdd(duel, user, previous, body.value);
  if (gameType === "lane_dodger") return playLane(duel, user, previous, body.action, body.value);
  return { error: "That game is not open yet." };
}

async function advanceOrFinish(
  duel: DuelRow,
  user: SessionUser,
  previous: string,
  nextState: string,
  done: boolean,
  score: number,
  view: PlayView,
) {
  if (done) {
    const finished = await finishArcade(duel, user, score);
    if ("error" in finished) return finished;
    return { play: view, ...finished };
  }
  const saved = await savePlay(duel, user.userKey, previous, nextState);
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: view };
}

async function playMemory(duel: DuelRow, user: SessionUser, previous: string, value?: number) {
  const state = JSON.parse(previous) as MemoryState;
  if (!Number.isInteger(value) || value === undefined || value < 0 || value > 15) return { error: "Tap a tile." };
  if (Date.now() < state.showUntil) return { play: memoryView(duel.seed, state), ignored: true };
  if (state.found.includes(value)) return { play: memoryView(duel.seed, state), ignored: true };
  const pattern = memoryPattern(duel.seed, state.round);
  const correct = pattern.includes(value);
  const found = correct ? [...state.found, value] : state.found;
  const misses = correct ? state.misses : state.misses + 1;
  const penaltyMs = correct ? state.penaltyMs : state.penaltyMs + MEMORY_PENALTY_MS;
  const roundDone = pattern.every((tile) => found.includes(tile)) || misses >= MEMORY_MISS_LIMIT;
  if (!roundDone) {
    const next = { ...state, found, misses, penaltyMs };
    const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
    if (!saved) return { error: "That tap arrived out of order. Try again." };
    return { play: memoryView(duel.seed, next), wrong: !correct };
  }
  if (state.round + 1 >= MEMORY_ROUNDS) {
    const score = adjustedScore(duel, user.userKey, penaltyMs);
    return advanceOrFinish(duel, user, previous, previous, true, score, memoryView(duel.seed, { ...state, found, misses, penaltyMs, round: MEMORY_ROUNDS }, true, score));
  }
  const next: MemoryState = { round: state.round + 1, showUntil: Date.now() + MEMORY_SHOW_MS, found: [], misses: 0, penaltyMs };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: memoryView(duel.seed, next), wrong: !correct };
}

async function playStroop(duel: DuelRow, user: SessionUser, previous: string, value?: number) {
  const state = JSON.parse(previous) as StroopState;
  if (!Number.isInteger(value) || value === undefined || value < 0 || value >= STROOP_COLORS.length) return { error: "Tap an ink color." };
  if (Date.now() < (state.openAt ?? 0) + ANSWER_FLOOR_MS) return { play: stroopView(duel.seed, state), ignored: true };
  const round = stroopRound(duel.seed, state.round);
  const correct = STROOP_COLORS[value] === round.ink;
  const penaltyMs = correct ? state.penaltyMs : state.penaltyMs + STROOP_PENALTY_MS;
  const nextRound = state.round + 1;
  if (nextRound >= STROOP_ROUNDS) {
    const score = adjustedScore(duel, user.userKey, penaltyMs);
    return advanceOrFinish(duel, user, previous, previous, true, score, stroopView(duel.seed, { round: STROOP_ROUNDS, penaltyMs }, true, score));
  }
  const next = { round: nextRound, penaltyMs, openAt: Date.now() };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: stroopView(duel.seed, next), wrong: !correct };
}

async function playMath(duel: DuelRow, user: SessionUser, previous: string, value?: number) {
  const state = JSON.parse(previous) as MathState;
  const question = mathQuestion(duel.seed, state.round);
  if (!Number.isInteger(value) || value === undefined || !question.choices.includes(value)) return { error: "Tap one of the answers." };
  if (Date.now() < (state.openAt ?? 0) + ANSWER_FLOOR_MS) return { play: mathView(duel.seed, state), ignored: true };
  const correct = value === question.answer;
  const penaltyMs = correct ? state.penaltyMs : state.penaltyMs + MATH_PENALTY_MS;
  const nextRound = state.round + 1;
  if (nextRound >= MATH_ROUNDS) {
    const score = adjustedScore(duel, user.userKey, penaltyMs);
    return advanceOrFinish(duel, user, previous, previous, true, score, mathView(duel.seed, { round: MATH_ROUNDS, penaltyMs }, true, score));
  }
  const next = { round: nextRound, penaltyMs, openAt: Date.now() };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: mathView(duel.seed, next), wrong: !correct };
}

async function playSequence(duel: DuelRow, user: SessionUser, previous: string, value?: number) {
  const state = JSON.parse(previous) as SequenceState;
  if (!Number.isInteger(value) || value === undefined || value < 0 || value >= SEQUENCE_PADS) return { error: "Tap a pad." };
  if (Date.now() < state.showUntil) return { play: sequenceView(duel.seed, state), ignored: true };
  const pads = sequencePads(duel.seed, state.round);
  const correct = pads[state.step] === value;
  if (correct) {
    const step = state.step + 1;
    if (step < pads.length) {
      const next = { ...state, step };
      const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
      if (!saved) return { error: "That tap arrived out of order. Try again." };
      return { play: sequenceView(duel.seed, next) };
    }
    if (state.round + 1 >= SEQUENCE_ROUNDS) {
      const score = adjustedScore(duel, user.userKey, state.penaltyMs);
      return advanceOrFinish(
        duel,
        user,
        previous,
        previous,
        true,
        score,
        sequenceView(duel.seed, { ...state, step, round: SEQUENCE_ROUNDS }, true, score),
      );
    }
    const round = state.round + 1;
    const next: SequenceState = {
      round,
      step: 0,
      misses: 0,
      penaltyMs: state.penaltyMs,
      showUntil: Date.now() + sequenceShowMs(sequencePads(duel.seed, round).length),
    };
    const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
    if (!saved) return { error: "That tap arrived out of order. Try again." };
    return { play: sequenceView(duel.seed, next) };
  }

  const misses = state.misses + 1;
  const penaltyMs = state.penaltyMs + SEQUENCE_PENALTY_MS;
  if (misses < SEQUENCE_MISS_LIMIT) {
    const next: SequenceState = {
      ...state,
      step: 0,
      misses,
      penaltyMs,
      showUntil: Date.now() + sequenceShowMs(pads.length),
    };
    const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
    if (!saved) return { error: "That tap arrived out of order. Try again." };
    return { play: sequenceView(duel.seed, next), wrong: true };
  }
  if (state.round + 1 >= SEQUENCE_ROUNDS) {
    const score = adjustedScore(duel, user.userKey, penaltyMs);
    return advanceOrFinish(
      duel,
      user,
      previous,
      previous,
      true,
      score,
      sequenceView(duel.seed, { ...state, misses, penaltyMs, round: SEQUENCE_ROUNDS }, true, score),
    );
  }
  const round = state.round + 1;
  const next: SequenceState = {
    round,
    step: 0,
    misses: 0,
    penaltyMs,
    showUntil: Date.now() + sequenceShowMs(sequencePads(duel.seed, round).length),
  };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: sequenceView(duel.seed, next), wrong: true };
}

async function playOdd(duel: DuelRow, user: SessionUser, previous: string, value?: number) {
  const state = JSON.parse(previous) as OddState;
  const round = oddRound(duel.seed, state.round);
  if (!Number.isInteger(value) || value === undefined || value < 0 || value >= round.tiles.length) return { error: "Tap a tile." };
  if (Date.now() < (state.openAt ?? 0) + ODD_FLOOR_MS) return { play: oddView(duel.seed, state), ignored: true };
  const correct = value === round.odd;
  const penaltyMs = correct ? state.penaltyMs : state.penaltyMs + ODD_PENALTY_MS;
  if (!correct) {
    const next = { ...state, penaltyMs };
    const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
    if (!saved) return { error: "That tap arrived out of order. Try again." };
    return { play: oddView(duel.seed, next), wrong: true };
  }
  if (state.round + 1 >= ODD_ROUNDS) {
    const score = adjustedScore(duel, user.userKey, penaltyMs);
    return advanceOrFinish(duel, user, previous, previous, true, score, oddView(duel.seed, { round: ODD_ROUNDS, penaltyMs, openAt: state.openAt }, true, score));
  }
  const next = { round: state.round + 1, penaltyMs, openAt: Date.now() };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: oddView(duel.seed, next) };
}

async function playLane(duel: DuelRow, user: SessionUser, previous: string, action?: string, value?: number) {
  const state = JSON.parse(previous) as LaneState;
  const elapsed = laneElapsed(duel, user.userKey);
  let lane = state.lane;
  if (action === "sync") lane = state.lane;
  else if (action === "left" || (action === undefined && value === 0)) lane = 0;
  else if (action === "right" || (action === undefined && value === 1)) lane = 1;
  else if (action === "toggle") lane = state.lane === 0 ? 1 : 0;
  else if (action !== undefined || value !== undefined) return { error: "Tap a lane." };

  const moves = lane === state.lane ? state.moves : rememberLaneMove(state.moves, elapsed, lane);
  const moved: LaneState = { ...state, lane, moves };
  const resolved = resolveLane(duel.seed, moved, elapsed, elapsed >= LANE_MS);
  const finished = resolved.state.shields <= 0 || elapsed >= LANE_MS;
  if (finished) {
    const maxScore = laneObstacles(duel.seed).length * LANE_POINTS;
    const score = Math.min(resolved.state.score, maxScore);
    return advanceOrFinish(
      duel,
      user,
      previous,
      previous,
      true,
      score,
      laneView(duel, user.userKey, { ...resolved.state, score }, true, score, resolved.hit),
    );
  }
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(resolved.state));
  if (!saved) return { error: "That move arrived out of order. Try again." };
  return { play: laneView(duel, user.userKey, resolved.state, false, null, resolved.hit), hit: resolved.hit };
}

async function waitForReaction(duel: DuelRow, user: SessionUser, previous: string) {
  const state = JSON.parse(previous) as ReactionState;
  const wait = Math.min(4_000, Math.max(0, state.goAt - Date.now()));
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  const fresh = await getDuel(duel.id);
  const raw = fresh ? readPlay(fresh, user.userKey) : null;
  const current = raw ? JSON.parse(raw) as ReactionState : state;
  return { play: reactionView(duel.seed, current) };
}

async function playReaction(duel: DuelRow, user: SessionUser, previous: string, action?: string) {
  if (action === "ready") return waitForReaction(duel, user, previous);
  if (action !== "tap") return { error: "Tap when the target appears." };
  const state = JSON.parse(previous) as ReactionState;
  if (state.scores.length >= REACTION_ROUNDS) return { error: "The reaction time is not plausible." };
  const now = Date.now();
  const score = now < state.goAt ? REACTION_FALSE_START_MS : Math.max(0, now - state.goAt);
  const scores = [...state.scores, score];
  if (scores.length >= REACTION_ROUNDS) {
    const average = Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length);
    const fastRounds = scores.filter((value) => value < REACTION_MIN_MS).length;
    if (average < REACTION_MIN_MS || fastRounds >= REACTION_FAST_ROUNDS) {
      const locked = JSON.stringify({ ...state, scores, round: REACTION_ROUNDS } satisfies ReactionState);
      await savePlay(duel, user.userKey, previous, locked);
      return { error: "The reaction time is not plausible." };
    }
    const finished = await finishArcade(duel, user, average);
    if ("error" in finished) return finished;
    return { play: reactionView(duel.seed, { ...state, scores, round: REACTION_ROUNDS }, true, average), ...finished };
  }
  const next: ReactionState = {
    round: state.round + 1,
    scores,
    goAt: now + reactionDelayMs(duel.seed, state.round + 1),
  };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That tap arrived out of order. Try again." };
  return { play: reactionView(duel.seed, next), falseStart: now < state.goAt, roundScore: score };
}

async function playSprint(duel: DuelRow, user: SessionUser, previous: string, value?: number) {
  const state = JSON.parse(previous) as SprintState;
  if (!Number.isInteger(value) || value !== state.next) {
    return { play: sprintView(duel.seed, state), ignored: true };
  }
  if (Date.now() - (state.lastTapAt ?? 0) < SPRINT_TAP_GAP_MS) {
    return { play: sprintView(duel.seed, state), ignored: true };
  }
  if (state.next < NUMBER_SPRINT_MAX) {
    const next = { next: state.next + 1, lastTapAt: Date.now() };
    const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
    if (!saved) return { error: "That tap arrived out of order. Try again." };
    return { play: sprintView(duel.seed, next) };
  }
  const started = startedAt(duel, user.userKey);
  const elapsed = started ? Date.now() - new Date(started).getTime() : 0;
  if (elapsed < MIN_NUMBER_SPRINT_MS) return { error: "The sprint finished faster than the server timing allows." };
  const finished = await finishArcade(duel, user, Math.round(elapsed));
  if ("error" in finished) return finished;
  return { play: sprintView(duel.seed, { next: NUMBER_SPRINT_MAX + 1 }, true, Math.round(elapsed)), ...finished };
}

async function playTimer(duel: DuelRow, user: SessionUser, previous: string, action?: string) {
  if (action !== "stop") return { error: "Stop the timer on the target." };
  const state = JSON.parse(previous) as TimerState;
  const elapsed = Date.now() - state.roundStartedAt;
  const target = stopTimerTargetMs(duel.seed, state.round);
  const deltas = [...state.deltas, Math.abs(elapsed - target)];
  if (deltas.length >= STOP_TIMER_ROUNDS) {
    const total = deltas.reduce((sum, value) => sum + value, 0);
    const finished = await finishArcade(duel, user, total);
    if ("error" in finished) return finished;
    return { play: timerView(duel.seed, { ...state, deltas, round: STOP_TIMER_ROUNDS }, true, total), ...finished };
  }
  const next: TimerState = { round: state.round + 1, deltas, roundStartedAt: Date.now() };
  const saved = await savePlay(duel, user.userKey, previous, JSON.stringify(next));
  if (!saved) return { error: "That stop arrived out of order. Try again." };
  return { play: timerView(duel.seed, next), roundScore: deltas[deltas.length - 1] };
}
