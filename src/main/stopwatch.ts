/**
 * The stopwatch's state. It lives here, in the main process, so it keeps
 * running while the panel is hidden, and it is saved on every change so a
 * running stopwatch is still running after a quit and reopen. The rules are in
 * shared/stopwatch-core.ts.
 *
 * The once-a-second menu-bar redraw while it runs is main/index.ts's (one tick
 * shared with the countdown timer).
 */
import { log } from './log';
import { JsonStore } from './store';
import { lap, pause, reset, sanitize, start, type StopwatchState } from '../shared/stopwatch-core';

const store = new JsonStore<{ state?: unknown }>('nudge-stopwatch');

let state: StopwatchState | null = null;

export function getStopwatch(): StopwatchState {
  if (state === null) state = sanitize(store.get('state'), Date.now());
  return state;
}

type ChangeListener = (state: StopwatchState) => void;
let onChange: ChangeListener | null = null;
/** `change` runs after every real change. */
export function onStopwatch(change: ChangeListener): void {
  onChange = change;
}

function apply(next: StopwatchState): StopwatchState {
  if (next === getStopwatch()) return next; // nothing changed: nothing to save or announce
  state = next;
  try {
    store.set('state', next);
  } catch (err) {
    // Could not save (disk full, folder not writable): carry on in memory, so
    // the panel and the menu bar still follow the real state.
    log('stopwatch', `save failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  onChange?.(next);
  return next;
}

export const startStopwatch = (): StopwatchState => apply(start(getStopwatch(), Date.now()));
export const pauseStopwatch = (): StopwatchState => apply(pause(getStopwatch(), Date.now()));
export const resetStopwatch = (): StopwatchState => apply(reset(getStopwatch()));
export const lapStopwatch = (): StopwatchState => apply(lap(getStopwatch(), Date.now()));
