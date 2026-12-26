/**
 * The countdown timer's rules, with the clock passed in so they can be tested.
 *
 * A running countdown is kept as the moment it ends (a wall-clock time), never
 * as a counter that has to be ticked. So it keeps counting while the panel is
 * hidden, through sleep, and across a quit and reopen. Every function returns
 * the SAME object when there is nothing to change, so a caller can tell a
 * no-op from a change.
 */

export interface CountdownState {
  /** The length that was set; reset goes back to it. */
  durationMs: number;
  running: boolean;
  /** Epoch ms when a running countdown reaches zero; null when not running. */
  endsAt: number | null;
  /** Time left while paused or idle. Zero once it has finished. */
  remainingMs: number;
  /** Optional short name ("tea", "standup"). */
  label: string;
  /** Epoch ms when it rang; stays set until dismissed. Null otherwise. */
  firedAt: number | null;
}

export const MIN_MS = 1000;
export const MAX_MS = 24 * 60 * 60_000;
export const DEFAULT_MS = 5 * 60_000;
export const MAX_LABEL = 40;
/** A countdown found finished longer ago than this is put back quietly instead of ringing. */
export const STALE_MS = 12 * 60 * 60_000;
/** Found finished at least this late, it is announced as having finished while you were away. */
export const AWAY_MS = 60_000;

export const IDLE: CountdownState = {
  durationMs: DEFAULT_MS,
  running: false,
  endsAt: null,
  remainingMs: DEFAULT_MS,
  label: '',
  firedAt: null,
};

const okMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const clamp = (ms: number): number => Math.min(MAX_MS, Math.max(MIN_MS, Math.round(ms)));
const cleanLabel = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_LABEL) : '');

/** Time left. A clock that jumped backwards never adds time beyond what is left to the end. */
export function remaining(state: CountdownState, now: number): number {
  if (state.running && state.endsAt !== null) return Math.max(0, state.endsAt - now);
  return state.remainingMs;
}

/**
 * Set the length and the label. A new length stops the countdown and puts it
 * at that length; the same length only changes the label, so naming a timer
 * that is running or paused does not disturb it.
 */
export function set(state: CountdownState, durationMs: number, label: string): CountdownState {
  if (!okMs(durationMs)) return state;
  const duration = clamp(durationMs);
  const name = cleanLabel(label);
  if (duration === state.durationMs && state.firedAt === null) {
    return name === state.label ? state : { ...state, label: name };
  }
  return { durationMs: duration, running: false, endsAt: null, remainingMs: duration, label: name, firedAt: null };
}

/** Start, or resume. One that has finished starts again from the full length. */
export function start(state: CountdownState, now: number): CountdownState {
  if (state.running) return state;
  const left = state.firedAt !== null || state.remainingMs <= 0 ? state.durationMs : state.remainingMs;
  return { ...state, running: true, endsAt: now + left, remainingMs: left, firedAt: null };
}

/** Pause. One that has already reached zero is left to ring. */
export function pause(state: CountdownState, now: number): CountdownState {
  if (!state.running) return state;
  const left = remaining(state, now);
  if (left <= 0) return state;
  return { ...state, running: false, endsAt: null, remainingMs: left };
}

/** Back to the set length, stopped. Also what dismissing a finished countdown does. */
export function reset(state: CountdownState): CountdownState {
  if (!state.running && state.firedAt === null && state.remainingMs === state.durationMs) return state;
  return { ...state, running: false, endsAt: null, remainingMs: state.durationMs, firedAt: null };
}

/** Add time, running or paused, never past MAX_MS left. Nothing to add to once it has finished. */
export function addTime(state: CountdownState, ms: number, now: number): CountdownState {
  if (!okMs(ms) || ms === 0 || state.firedAt !== null) return state;
  if (state.running && state.endsAt !== null) {
    // From `now` when it is already due, so adding a minute gives a minute.
    const endsAt = Math.min(Math.max(state.endsAt, now) + ms, now + MAX_MS);
    return endsAt === state.endsAt ? state : { ...state, endsAt };
  }
  const left = Math.min(state.remainingMs + ms, MAX_MS);
  return left === state.remainingMs ? state : { ...state, remainingMs: left };
}

export function isDue(state: CountdownState, now: number): boolean {
  return state.running && state.endsAt !== null && state.endsAt <= now;
}

/** Mark it finished. Only a due countdown fires, and firing stops it, so it happens once. */
export function fire(state: CountdownState, now: number): CountdownState {
  if (!isDue(state, now)) return state;
  return { ...state, running: false, endsAt: null, remainingMs: 0, firedAt: now };
}

/** Stop the ringing: a finished countdown goes back to its set length. */
export function dismiss(state: CountdownState): CountdownState {
  return state.firedAt === null ? state : reset(state);
}

/**
 * What to do with a countdown when looking at it again (the timer went off,
 * the app was opened, the computer woke up). Not due: nothing. Due: it fires,
 * and `lateMs` says how long ago it should have. Due more than STALE_MS ago:
 * it is put back without ringing.
 */
export function catchUp(state: CountdownState, now: number): { state: CountdownState; fired: boolean; lateMs: number } {
  if (!isDue(state, now) || state.endsAt === null) return { state, fired: false, lateMs: 0 };
  const lateMs = now - state.endsAt;
  if (lateMs > STALE_MS) return { state: reset(state), fired: false, lateMs };
  return { state: fire(state, now), fired: true, lateMs };
}

/** The line the widget and the notification say when it finishes. */
export function alarmText(state: CountdownState, away: boolean): string {
  const base = away ? 'your timer finished while you were away' : "time's up";
  return state.label === '' ? `hi! ${base}` : `hi! ${base}: ${state.label}`;
}

/**
 * Whatever was read from disk, made safe to use. Anything unusable becomes
 * idle. A running countdown whose end has passed is kept as it is, so the
 * caller can ring for it; an end further off than MAX_MS (damaged file, or the
 * clock was set back) is pulled in to MAX_MS from now.
 */
export function sanitize(raw: unknown, now: number): CountdownState {
  if (typeof raw !== 'object' || raw === null) return IDLE;
  const r = raw as Record<string, unknown>;
  const durationMs = okMs(r.durationMs) ? clamp(r.durationMs) : DEFAULT_MS;
  const label = cleanLabel(r.label);
  const endsAt = okMs(r.endsAt) ? r.endsAt : null;
  if (r.running === true && endsAt !== null) {
    const end = Math.min(endsAt, now + MAX_MS);
    return { durationMs, running: true, endsAt: end, remainingMs: Math.max(0, end - now), label, firedAt: null };
  }
  const firedAt = okMs(r.firedAt) ? r.firedAt : null;
  if (firedAt !== null) return { durationMs, running: false, endsAt: null, remainingMs: 0, label, firedAt };
  const left = okMs(r.remainingMs) && r.remainingMs > 0 ? Math.min(Math.round(r.remainingMs), MAX_MS) : durationMs;
  return { durationMs, running: false, endsAt: null, remainingMs: left, label, firedAt: null };
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * `mm:ss`, or `h:mm:ss` from one hour on. Rounded UP to the next second, so it
 * reads 00:01 until the very end and never 00:00 while time is left.
 */
export function formatRemaining(ms: number): string {
  const totalSec = Math.ceil((okMs(ms) ? ms : 0) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

const UNIT_MS: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1000 };

/**
 * Read a typed length: "90" is minutes, "1:30" is m:ss, "1:30:00" is h:mm:ss,
 * and "45s", "2h", "1h30m", "1h 30m 10s" spell their units. Returns ms, or
 * null when it cannot be read or is outside one second to 24 hours.
 */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (t === '') return null;
  let ms: number | null = null;

  if (/^\d+(\.\d+)?$/.test(t)) {
    ms = Number(t) * 60_000;
  } else if (/^\d+(:\d{1,2}){1,2}$/.test(t)) {
    const parts = t.split(':').map(Number);
    // The parts after the first are minutes/seconds within the hour/minute.
    if (parts.slice(1).some((p) => p >= 60)) return null;
    const [h, m, s] = parts.length === 3 ? parts : [0, parts[0], parts[1]];
    ms = h * 3_600_000 + m * 60_000 + s * 1000;
  } else if (/^(\d+(\.\d+)?\s*[hms]\s*)+$/.test(t)) {
    const seen = new Set<string>();
    ms = 0;
    for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*([hms])/g)) {
      if (seen.has(m[2])) return null; // "5m5m" is a slip, not ten minutes
      seen.add(m[2]);
      ms += Number(m[1]) * UNIT_MS[m[2]];
    }
  }

  if (ms === null || !Number.isFinite(ms)) return null;
  ms = Math.round(ms);
  return ms >= MIN_MS && ms <= MAX_MS ? ms : null;
}
