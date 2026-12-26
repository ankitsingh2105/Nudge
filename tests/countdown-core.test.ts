import { describe, expect, test } from 'vitest';
import {
  addTime,
  alarmText,
  catchUp,
  DEFAULT_MS,
  dismiss,
  fire,
  formatRemaining,
  IDLE,
  isDue,
  MAX_LABEL,
  MAX_MS,
  MIN_MS,
  parseDuration,
  pause,
  remaining,
  reset,
  sanitize,
  set,
  STALE_MS,
  start,
  type CountdownState,
} from '../src/shared/countdown-core';

const T0 = 1_700_000_000_000;
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

const five = (label = ''): CountdownState => set(IDLE, 5 * MIN, label);
const ten = (label = ''): CountdownState => set(IDLE, 10 * MIN, label);

describe('set', () => {
  test('sets the length and the label, stopped at the full length', () => {
    expect(ten(' tea ')).toEqual({ durationMs: 10 * MIN, running: false, endsAt: null, remainingMs: 10 * MIN, label: 'tea', firedAt: null });
  });

  test('keeps the length between one second and 24 hours, and the label short', () => {
    expect(set(IDLE, 10, '').durationMs).toBe(MIN_MS);
    expect(set(IDLE, 99 * HOUR, '').durationMs).toBe(MAX_MS);
    expect(set(IDLE, MIN, 'x'.repeat(200)).label).toHaveLength(MAX_LABEL);
    expect(set(IDLE, Number.NaN, 'a')).toBe(IDLE);
    expect(set(IDLE, -5, 'a')).toBe(IDLE);
  });

  test('a new length stops a running countdown; the same length only renames it', () => {
    const running = start(ten(), T0);
    expect(set(running, 10 * MIN, 'tea')).toEqual({ ...running, label: 'tea' });
    expect(set(running, 10 * MIN, '')).toBe(running);
    expect(set(running, 3 * MIN, 'tea')).toEqual({ ...set(IDLE, 3 * MIN, 'tea') });
  });

  test('the same length then reset puts a paused countdown back to the full length (re-picking a length)', () => {
    const paused = pause(start(five('tea'), T0), T0 + 170 * SEC);
    expect(paused.remainingMs).toBe(130 * SEC);
    const same = set(paused, 5 * MIN, 'tea');
    expect(same).toBe(paused); // set alone does not disturb it
    const again = reset(same);
    expect(again).toEqual(five('tea'));
    expect(remaining(start(again, T0 + HOUR), T0 + HOUR)).toBe(5 * MIN);
  });

  test('a paused countdown extended past its set length still differs from it, and reset brings it back', () => {
    const paused = pause(start(set(IDLE, MIN, ''), T0), T0 + 30 * SEC);
    const longer = addTime(paused, 5 * MIN, T0 + 30 * SEC);
    expect(longer.remainingMs).toBe(5 * MIN + 30 * SEC);
    expect(longer.remainingMs).not.toBe(longer.durationMs);
    expect(reset(set(longer, MIN, ''))).toEqual(set(IDLE, MIN, ''));
  });

  test('setting a finished countdown clears the alarm even at the same length', () => {

    const fired = fire(start(ten(), T0), T0 + 10 * MIN);
    expect(set(fired, 10 * MIN, '')).toEqual(ten());
  });
});

describe('start / pause / remaining', () => {
  test('counts down from the moment it starts, without being ticked', () => {
    const s = start(ten(), T0);
    expect(s.running).toBe(true);
    expect(s.endsAt).toBe(T0 + 10 * MIN);
    expect(remaining(s, T0 + 4 * MIN)).toBe(6 * MIN);
    expect(remaining(s, T0 + 11 * MIN)).toBe(0);
    expect(start(s, T0 + MIN)).toBe(s);
  });

  test('pause keeps what is left, resume carries on from there', () => {
    const paused = pause(start(ten(), T0), T0 + 4 * MIN);
    expect(paused).toMatchObject({ running: false, endsAt: null, remainingMs: 6 * MIN });
    expect(remaining(paused, T0 + HOUR)).toBe(6 * MIN);
    expect(pause(paused, T0 + HOUR)).toBe(paused);
    const resumed = start(paused, T0 + HOUR);
    expect(resumed.endsAt).toBe(T0 + HOUR + 6 * MIN);
  });

  test('a countdown that has reached zero cannot be paused out of ringing', () => {
    const s = start(ten(), T0);
    expect(pause(s, T0 + 10 * MIN)).toBe(s);
  });

  test('reset goes back to the set length, and is a no-op when already there', () => {
    const s = start(ten('tea'), T0);
    expect(reset(s)).toEqual(ten('tea'));
    expect(reset(pause(s, T0 + MIN))).toEqual(ten('tea'));
    const idle = ten();
    expect(reset(idle)).toBe(idle);
  });
});

describe('addTime', () => {
  test('pushes the end back while running', () => {
    const s = addTime(start(ten(), T0), MIN, T0 + 2 * MIN);
    expect(s.endsAt).toBe(T0 + 11 * MIN);
    expect(s.durationMs).toBe(10 * MIN);
  });

  test('adds to what is left while paused or idle', () => {
    const paused = pause(start(ten(), T0), T0 + 4 * MIN);
    expect(addTime(paused, 5 * MIN, T0 + HOUR).remainingMs).toBe(11 * MIN);
    expect(addTime(ten(), MIN, T0).remainingMs).toBe(11 * MIN);
  });

  test('never leaves more than 24 hours, and ignores nonsense', () => {
    const s = start(set(IDLE, MAX_MS, ''), T0);
    expect(addTime(s, HOUR, T0)).toBe(s);
    expect(addTime(set(IDLE, MAX_MS, ''), HOUR, T0).remainingMs).toBe(MAX_MS);
    expect(addTime(s, 0, T0)).toBe(s);
    expect(addTime(s, -MIN, T0)).toBe(s);
    expect(addTime(s, Number.NaN, T0)).toBe(s);
  });

  test('adding to one that is already due gives that much time from now', () => {
    const s = addTime(start(ten(), T0), MIN, T0 + 30 * MIN);
    expect(remaining(s, T0 + 30 * MIN)).toBe(MIN);
  });

  test('does nothing once it has finished', () => {
    const fired = fire(start(ten(), T0), T0 + 10 * MIN);
    expect(addTime(fired, MIN, T0 + 11 * MIN)).toBe(fired);
  });
});

describe('isDue / fire / dismiss', () => {
  test('is due from the end onwards, only while running', () => {
    const s = start(ten(), T0);
    expect(isDue(s, T0 + 10 * MIN - 1)).toBe(false);
    expect(isDue(s, T0 + 10 * MIN)).toBe(true);
    expect(isDue(ten(), T0 + HOUR)).toBe(false);
    expect(isDue(pause(s, T0 + MIN), T0 + HOUR)).toBe(false);
  });

  test('fires exactly once', () => {
    const s = start(ten('tea'), T0);
    expect(fire(s, T0 + MIN)).toBe(s);
    const fired = fire(s, T0 + 10 * MIN + 40);
    expect(fired).toEqual({ durationMs: 10 * MIN, running: false, endsAt: null, remainingMs: 0, label: 'tea', firedAt: T0 + 10 * MIN + 40 });
    expect(fire(fired, T0 + 11 * MIN)).toBe(fired);
    expect(isDue(fired, T0 + HOUR)).toBe(false);
  });

  test('dismiss puts a finished countdown back, and leaves any other alone', () => {
    const fired = fire(start(ten('tea'), T0), T0 + 10 * MIN);
    expect(dismiss(fired)).toEqual(ten('tea'));
    const running = start(ten(), T0);
    expect(dismiss(running)).toBe(running);
  });

  test('starting a finished countdown runs the full length again', () => {
    const fired = fire(start(ten(), T0), T0 + 10 * MIN);
    const again = start(fired, T0 + HOUR);
    expect(again).toMatchObject({ running: true, endsAt: T0 + HOUR + 10 * MIN, firedAt: null });
  });
});

describe('catchUp (timer went off, app reopened, computer woke)', () => {
  test('nothing to do while time is left, or when it is not running', () => {
    const s = start(ten(), T0);
    expect(catchUp(s, T0 + MIN)).toEqual({ state: s, fired: false, lateMs: 0 });
    expect(catchUp(s, T0 + MIN).state).toBe(s);
    const idle = ten();
    expect(catchUp(idle, T0 + HOUR).state).toBe(idle);
  });

  test('fires when due, and says how late', () => {
    const r = catchUp(start(ten(), T0), T0 + 10 * MIN + 3 * HOUR);
    expect(r.fired).toBe(true);
    expect(r.lateMs).toBe(3 * HOUR);
    expect(r.state.firedAt).toBe(T0 + 10 * MIN + 3 * HOUR);
  });

  test('one that finished more than 12 hours ago is reset without ringing', () => {
    const s = start(ten('tea'), T0);
    expect(catchUp(s, T0 + 10 * MIN + STALE_MS).fired).toBe(true);
    const r = catchUp(s, T0 + 10 * MIN + STALE_MS + 1);
    expect(r.fired).toBe(false);
    expect(r.state).toEqual(ten('tea'));
  });

  test('a second look after firing does nothing', () => {
    const first = catchUp(start(ten(), T0), T0 + 10 * MIN);
    const second = catchUp(first.state, T0 + 11 * MIN);
    expect(second.fired).toBe(false);
    expect(second.state).toBe(first.state);
  });
});

describe('alarmText', () => {
  test('says the label when there is one', () => {
    expect(alarmText(five(), false)).toBe("hi! time's up");
    expect(alarmText(five('tea'), false)).toBe("hi! time's up: tea");
    expect(alarmText(five(), true)).toBe('hi! your timer finished while you were away');
    expect(alarmText(five('tea'), true)).toBe('hi! your timer finished while you were away: tea');
  });
});

describe('sanitize', () => {
  test('anything unusable becomes idle', () => {
    for (const raw of [undefined, null, 'x', 7, []]) expect(sanitize(raw, T0)).toEqual(IDLE);
    expect(sanitize({ durationMs: 'x', running: 'yes', remainingMs: -4, label: 9 }, T0)).toEqual(IDLE);
  });

  test('a saved state survives a round trip through JSON', () => {
    const running = start(ten('tea'), T0);
    expect(sanitize(JSON.parse(JSON.stringify(running)), T0 + MIN)).toEqual({ ...running, remainingMs: 9 * MIN });
    const paused = pause(running, T0 + MIN);
    expect(sanitize(JSON.parse(JSON.stringify(paused)), T0 + HOUR)).toEqual(paused);
    const fired = fire(running, T0 + 10 * MIN);
    expect(sanitize(JSON.parse(JSON.stringify(fired)), T0 + HOUR)).toEqual(fired);
  });

  test('a running countdown whose end passed while the app was shut is still due', () => {
    const s = sanitize({ durationMs: 10 * MIN, running: true, endsAt: T0, remainingMs: 10 * MIN, label: '', firedAt: null }, T0 + HOUR);
    expect(isDue(s, T0 + HOUR)).toBe(true);
    expect(catchUp(s, T0 + HOUR)).toMatchObject({ fired: true, lateMs: HOUR });
  });

  test('running without an end is not running; an end too far off is pulled in', () => {
    expect(sanitize({ durationMs: MIN, running: true, endsAt: null }, T0)).toEqual(set(IDLE, MIN, ''));
    expect(sanitize({ durationMs: MIN, running: true, endsAt: T0 + 90 * HOUR }, T0).endsAt).toBe(T0 + MAX_MS);
  });

  test('bad lengths fall back, and what is left is never zero when idle', () => {
    expect(sanitize({ durationMs: 5, remainingMs: 0 }, T0)).toMatchObject({ durationMs: MIN_MS, remainingMs: MIN_MS });
    expect(sanitize({ remainingMs: 2 * MIN }, T0)).toMatchObject({ durationMs: DEFAULT_MS, remainingMs: 2 * MIN });
    expect(sanitize({ durationMs: MIN, remainingMs: 99 * HOUR }, T0).remainingMs).toBe(MAX_MS);
  });
});

describe('formatRemaining', () => {
  test('mm:ss under an hour, h:mm:ss from one hour on', () => {
    expect(formatRemaining(5 * MIN)).toBe('05:00');
    expect(formatRemaining(59 * MIN + 59 * SEC)).toBe('59:59');
    expect(formatRemaining(HOUR)).toBe('1:00:00');
    expect(formatRemaining(MAX_MS)).toBe('24:00:00');
    expect(formatRemaining(HOUR + 2 * MIN + 3 * SEC)).toBe('1:02:03');
  });

  test('rounds up, so it never reads 00:00 while time is left', () => {
    expect(formatRemaining(1)).toBe('00:01');
    expect(formatRemaining(999)).toBe('00:01');
    expect(formatRemaining(1000)).toBe('00:01');
    expect(formatRemaining(1001)).toBe('00:02');
    expect(formatRemaining(HOUR - 1)).toBe('1:00:00');
    expect(formatRemaining(0)).toBe('00:00');
  });

  test('nonsense reads as zero', () => {
    expect(formatRemaining(-5)).toBe('00:00');
    expect(formatRemaining(Number.NaN)).toBe('00:00');
  });
});

describe('parseDuration', () => {
  test('a bare number is minutes', () => {
    expect(parseDuration('90')).toBe(90 * MIN);
    expect(parseDuration(' 5 ')).toBe(5 * MIN);
    expect(parseDuration('1.5')).toBe(90 * SEC);
  });

  test('clock forms: m:ss and h:mm:ss', () => {
    expect(parseDuration('1:30')).toBe(90 * SEC);
    expect(parseDuration('90:00')).toBe(90 * MIN);
    expect(parseDuration('1:30:00')).toBe(90 * MIN);
    expect(parseDuration('0:05')).toBe(5 * SEC);
    expect(parseDuration('1:75')).toBeNull();
    expect(parseDuration('1:60:00')).toBeNull();
    expect(parseDuration('1:2:3:4')).toBeNull();
  });

  test('spelled units, in any mix', () => {
    expect(parseDuration('45s')).toBe(45 * SEC);
    expect(parseDuration('2h')).toBe(2 * HOUR);
    expect(parseDuration('1h30m')).toBe(90 * MIN);
    expect(parseDuration('1H 30M 10S')).toBe(90 * MIN + 10 * SEC);
    expect(parseDuration('25 m')).toBe(25 * MIN);
    expect(parseDuration('1.5h')).toBe(90 * MIN);
    expect(parseDuration('5m5m')).toBeNull();
  });

  test('unreadable or out of range is null', () => {
    for (const bad of ['', '   ', 'abc', '5x', 'm', '-5', '1:', ':30', '0', '0s', '0:00', '25h', '1441', '24:00:01']) {
      expect(parseDuration(bad)).toBeNull();
    }
    expect(parseDuration('24h')).toBe(MAX_MS);
    expect(parseDuration('1s')).toBe(MIN_MS);
  });
});
