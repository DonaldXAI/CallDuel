import { sql } from "@/lib/db";
import {
  MIN_NUMBER_SPRINT_MS,
  NUMBER_SPRINT_MAX,
  REACTION_FALSE_START_MS,
  REACTION_ROUNDS,
  STOP_TIMER_ROUNDS,
  gameMeta,
  numberSprintGrid,
  reactionDelayMs,
  stopTimerTargetMs,
} from "@/lib/games";
import { getDuel, startRun, submitScore, type DuelRow } from "@/lib/duels";
import type { SessionUser } from "@/lib/session";

type ReactionState = { round: number; scores: number[]; goAt: number };
type SprintState = { next: number };
type TimerState = { round: number; deltas: number[]; roundStartedAt: number };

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
  return {
    gameType: "reaction",
    seed,
    round: state.round,
    delayMs: Math.max(0, state.goAt - Date.now()),
    targetMs: 0,
    next: 0,
    grid: [],
    scores: state.scores,
    done,
    score,
  };
}

function sprintView(seed: string, state: SprintState, done = false, score: number | null = null): PlayView {
  return {
    gameType: "number_sprint",
    seed,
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
    seed,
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

async function finishArcade(duel: DuelRow, user: SessionUser, score: number) {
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
    state = JSON.stringify({ next: 1 } satisfies SprintState);
  } else if (gameType === "stop_timer") {
    const next: TimerState = { round: 0, deltas: [], roundStartedAt: Date.now() };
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
  return timerView(duel.seed, JSON.parse(raw) as TimerState);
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
  return { error: "That game is not open yet." };
}

async function playReaction(duel: DuelRow, user: SessionUser, previous: string, action?: string) {
  if (action !== "tap") return { error: "Tap when the target appears." };
  const state = JSON.parse(previous) as ReactionState;
  const now = Date.now();
  const score = now < state.goAt ? REACTION_FALSE_START_MS : Math.max(0, now - state.goAt);
  const scores = [...state.scores, score];
  if (scores.length >= REACTION_ROUNDS) {
    const average = Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length);
    if (average < 80) return { error: "The reaction time is not plausible." };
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
  if (state.next < NUMBER_SPRINT_MAX) {
    const next = { next: state.next + 1 };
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
