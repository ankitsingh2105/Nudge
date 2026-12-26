/**
 * The stopwatch's state. It lives here, in the main process, so it keeps
 * running while the panel is hidden, and it is saved on every change so a
 * running stopwatch is still running after a quit and reopen. The rules are in
 * shared/stopwatch-core.ts.
 *
 * While it runs, a once-a-second timer lets the menu bar show the time. The
 * timer is stopped on pause, reset and quit.
 */
import { log } from './log';
import { JsonStore } from './store';
import { elapsed, lap, pause, reset, sanitize, start, type StopwatchState } from '../shared/stopwatch-core';

const store = new JsonStore<{ state?: unknown }>('nudge-stopwatch');

let state: StopwatchState | null = null;

export function getStopwatch(): StopwatchState {
  if (state === null) state = sanitize(store.get('state'), Date.now());
  return state;
}

type ChangeListener = (state: StopwatchState) => void;
let onChange: ChangeListener | null = null;
let onTick: (() => void) | null = null;
/** `change` runs after every real change; `tick` once a second while running. */
export function onStopwatch(change: ChangeListener, tick: () => void): void {
  onChange = change;
  onTick = tick;
}

let timer: NodeJS.Timeout | null = null;

export function stopStopwatchLoop(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

/** Wake just after each whole second of elapsed time, so the menu bar never shows a stale second. */
function armTick(): void {
  stopStopwatchLoop();
  const s = getStopwatch();
  if (!s.running) return;
  timer = setTimeout(() => {
    onTick?.();
    armTick();
  }, 1000 - (elapsed(s, Date.now()) % 1000) + 5);
}

/** Call once at start-up: a stopwatch left running picks up its menu-bar timer again. */
export function startStopwatchLoop(): void {
  armTick();
}

function apply(next: StopwatchState): StopwatchState {
  if (next === getStopwatch()) return next; // nothing changed: nothing to save or announce
  state = next;
  try {
    store.set('state', next);
  } catch (err) {
    // Could not save (disk full, folder not writable): carry on in memory, so
    // the panel, the menu bar and the timer still follow the real state.
    log('stopwatch', `save failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  armTick();
  onChange?.(next);
  return next;
}

export const startStopwatch = (): StopwatchState => apply(start(getStopwatch(), Date.now()));
export const pauseStopwatch = (): StopwatchState => apply(pause(getStopwatch(), Date.now()));
export const resetStopwatch = (): StopwatchState => apply(reset(getStopwatch()));
export const lapStopwatch = (): StopwatchState => apply(lap(getStopwatch(), Date.now()));
