/**
 * The countdown timer's state. It lives here, in the main process, so it keeps
 * counting while the panel is hidden, and it is saved on every change so a
 * running countdown is still running after a quit and reopen. The rules are in
 * shared/countdown-core.ts.
 *
 * One timeout is aimed at the moment it ends. It is re-aimed on every change
 * and at start-up, and the countdown is looked at again when the computer
 * wakes, so one that ran out during sleep (or while the app was shut) still
 * rings. Once it has rung it rings again like a task reminder does, every
 * NAG_GAP_MS, until it is dismissed.
 */
import { Notification as ElectronNotification, powerMonitor } from 'electron';
import { log } from './log';
import { JsonStore } from './store';
import { MAX_NUDGES, NAG_GAP_MS } from './task-core';
import {
  addTime,
  alarmText,
  AWAY_MS,
  catchUp,
  dismiss,
  pause,
  reset,
  sanitize,
  set,
  start,
  type CountdownState,
} from '../shared/countdown-core';

const store = new JsonStore<{ state?: unknown }>('nudge-countdown');

let state: CountdownState | null = null;

export function getCountdown(): CountdownState {
  if (state === null) state = sanitize(store.get('state'), Date.now());
  return state;
}

export interface CountdownHooks {
  /** After every real change. */
  change: (state: CountdownState) => void;
  /** It is ringing: `text` is what to say, `first` is false for the repeats. */
  ring: (state: CountdownState, text: string, first: boolean) => void;
  /** The notification was clicked. */
  open: () => void;
}
let hooks: CountdownHooks | null = null;
export function onCountdown(next: CountdownHooks): void {
  hooks = next;
}

let timer: NodeJS.Timeout | null = null;
/** How many times the current alarm has rung, and what it says. Zero when nothing is ringing. */
let rings = 0;
let ringText = '';

export function stopCountdownLoop(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

/** Aim the one timeout: at the end of a running countdown, or at the next ring of a finished one. */
function arm(): void {
  stopCountdownLoop();
  const s = getCountdown();
  if (s.running && s.endsAt !== null) {
    timer = setTimeout(check, Math.max(0, s.endsAt - Date.now()) + 5);
  } else if (s.firedAt !== null && rings > 0 && rings < MAX_NUDGES) {
    timer = setTimeout(() => ring(false), NAG_GAP_MS);
  }
}

/**
 * The alarm's notification, held here so it is not garbage-collected: a
 * collected notification loses its click handler, and a click on the banner
 * later would open nothing.
 */
let lastNote: ElectronNotification | null = null;

function clearNote(): void {
  try {
    lastNote?.close();
  } catch {
    // Already gone.
  }
  lastNote = null;
}

function notify(text: string): void {
  if (!ElectronNotification.isSupported()) return;
  try {
    clearNote();
    // silent:false (the default) plays the system notification sound.
    lastNote = new ElectronNotification({ title: '⏰ Timer', body: text.replace(/^hi! /, ''), silent: false });
    lastNote.on('click', () => hooks?.open());
    lastNote.show();
  } catch {
    // A missing notification centre must never break the timer.
  }
}

function ring(first: boolean): void {
  const s = getCountdown();
  if (s.firedAt === null) return;
  rings += 1;
  if (first) notify(ringText);
  hooks?.ring(s, ringText, first);
  arm();
}

function save(next: CountdownState): void {
  state = next;
  try {
    store.set('state', next);
  } catch (err) {
    // Could not save (disk full, folder not writable): carry on in memory.
    log('countdown', `save failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Look at the countdown again: ring if it has run out. `launch` is the look at start-up. */
function check(launch = false): void {
  const result = catchUp(getCountdown(), Date.now());
  if (result.state === getCountdown()) {
    arm(); // not due yet (the timeout came early, or the clock moved): aim again
    return;
  }
  save(result.state);
  hooks?.change(result.state);
  if (!result.fired) {
    log('countdown', 'finished long ago — reset without ringing');
    arm();
    return;
  }
  ringText = alarmText(result.state, launch || result.lateMs >= AWAY_MS);
  rings = 0;
  log('countdown', `finished${result.lateMs >= 1000 ? ` (${Math.round(result.lateMs / 1000)}s late)` : ''}`);
  ring(true);
}

/** Call once at start-up, after onCountdown: rings for one that ran out while the app was shut. */
export function startCountdownLoop(): void {
  check(true);
  powerMonitor.on('resume', () => check());
}

function apply(next: CountdownState): CountdownState {
  if (next === getCountdown()) return next; // nothing changed: nothing to save or announce
  save(next);
  if (next.firedAt === null) {
    rings = 0;
    clearNote(); // dismissed or started again: the banner goes too
  }
  arm();
  hooks?.change(next);
  return next;
}

export const setCountdown = (durationMs: number, label: string): CountdownState =>
  apply(set(getCountdown(), Number(durationMs), String(label ?? '')));
export const startCountdown = (): CountdownState => apply(start(getCountdown(), Date.now()));
export const pauseCountdown = (): CountdownState => apply(pause(getCountdown(), Date.now()));
export const resetCountdown = (): CountdownState => apply(reset(getCountdown()));
export const addCountdown = (ms: number): CountdownState => apply(addTime(getCountdown(), Number(ms), Date.now()));
export const dismissCountdown = (): CountdownState => apply(dismiss(getCountdown()));
