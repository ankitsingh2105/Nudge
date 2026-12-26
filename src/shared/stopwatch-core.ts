/**
 * The stopwatch's rules, with the clock passed in so they can be tested.
 *
 * Time is kept as "what was banked before this run" plus "when this run
 * started" (a wall-clock moment), never as a counter that has to be ticked.
 * So it keeps counting while the panel is hidden, and across a quit and
 * reopen. Every function returns the SAME object when there is nothing to
 * change, so a caller can tell a no-op from a change.
 */

export interface StopwatchState {
  running: boolean;
  /** Epoch ms when the current run began; null when not running. */
  startedAt: number | null;
  /** Time banked by the runs before the current one. */
  accumulatedMs: number;
  /** Total elapsed ms at each lap, oldest first. */
  laps: number[];
}

export interface LapRow {
  /** 1 for the first lap taken. */
  n: number;
  /** Time since the lap before it. */
  splitMs: number;
  /** Total elapsed when the lap was taken. */
  totalMs: number;
}

export const MAX_LAPS = 99;

export const IDLE: StopwatchState = { running: false, startedAt: null, accumulatedMs: 0, laps: [] };

const okMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Total elapsed time. A clock that jumped backwards never takes time away. */
export function elapsed(state: StopwatchState, now: number): number {
  const run = state.running && state.startedAt !== null ? Math.max(0, now - state.startedAt) : 0;
  return state.accumulatedMs + run;
}

export function start(state: StopwatchState, now: number): StopwatchState {
  if (state.running) return state;
  return { ...state, running: true, startedAt: now };
}

export function pause(state: StopwatchState, now: number): StopwatchState {
  if (!state.running) return state;
  return { ...state, running: false, startedAt: null, accumulatedMs: elapsed(state, now) };
}

export function reset(state: StopwatchState): StopwatchState {
  if (!state.running && state.accumulatedMs === 0 && state.laps.length === 0) return state;
  return IDLE;
}

/** Mark a lap. Only while running, and only up to MAX_LAPS. */
export function lap(state: StopwatchState, now: number): StopwatchState {
  if (!state.running || state.laps.length >= MAX_LAPS) return state;
  // Never below the lap before it, so a split cannot be negative.
  const total = Math.max(elapsed(state, now), state.laps[state.laps.length - 1] ?? 0);
  return { ...state, laps: [...state.laps, total] };
}

/** The laps as shown: newest first. */
export function lapRows(state: StopwatchState): LapRow[] {
  return state.laps
    .map((totalMs, i) => ({ n: i + 1, splitMs: Math.max(0, totalMs - (i > 0 ? state.laps[i - 1] : 0)), totalMs }))
    .reverse();
}

/**
 * Whatever was read from disk, made safe to use. Anything unusable becomes idle.
 * A run that claims to have started after `now` (damaged file, or the clock was
 * set back) is taken to start now, so it counts on instead of sitting frozen.
 */
export function sanitize(raw: unknown, now: number): StopwatchState {
  if (typeof raw !== 'object' || raw === null) return IDLE;
  const r = raw as Record<string, unknown>;
  const startedAt = okMs(r.startedAt) ? r.startedAt : null;
  const running = r.running === true && startedAt !== null;
  const laps = Array.isArray(r.laps)
    ? r.laps
        .filter(okMs)
        .sort((a, b) => a - b)
        .slice(0, MAX_LAPS)
    : [];
  return {
    running,
    startedAt: running ? Math.min(startedAt, now) : null,
    accumulatedMs: okMs(r.accumulatedMs) ? r.accumulatedMs : 0,
    laps,
  };
}

const two = (n: number) => String(n).padStart(2, '0');

/** `mm:ss.cc` under an hour, `hh:mm:ss` from one hour on. */
export function formatElapsed(ms: number): string {
  const t = okMs(ms) ? Math.floor(ms) : 0;
  const totalSec = Math.floor(t / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${two(h)}:${two(m)}:${two(s)}`;
  return `${two(m)}:${two(s)}.${two(Math.floor((t % 1000) / 10))}`;
}

/** The short form for the menu bar: `m:ss`, or `h:mm:ss` from one hour on. */
export function formatClock(ms: number): string {
  const totalSec = Math.floor((okMs(ms) ? ms : 0) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
