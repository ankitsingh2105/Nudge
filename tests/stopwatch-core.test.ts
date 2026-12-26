import { describe, expect, test } from 'vitest';
import {
  elapsed,
  formatClock,
  formatElapsed,
  IDLE,
  lap,
  lapRows,
  MAX_LAPS,
  pause,
  reset,
  sanitize,
  start,
  type StopwatchState,
} from '../src/shared/stopwatch-core';

const T0 = 1_700_000_000_000;
const SEC = 1000;

describe('start / pause / elapsed', () => {
  test('counts from the wall-clock start, and banks the time on pause', () => {
    const running = start(IDLE, T0);
    expect(running).toEqual({ running: true, startedAt: T0, accumulatedMs: 0, laps: [] });
    expect(elapsed(running, T0 + 5 * SEC)).toBe(5 * SEC);

    const paused = pause(running, T0 + 5 * SEC);
    expect(paused).toEqual({ running: false, startedAt: null, accumulatedMs: 5 * SEC, laps: [] });
    expect(elapsed(paused, T0 + 60 * SEC)).toBe(5 * SEC);

    const resumed = start(paused, T0 + 100 * SEC);
    expect(elapsed(resumed, T0 + 102 * SEC)).toBe(7 * SEC);
  });

  test('start while running and pause while stopped change nothing', () => {
    const running = start(IDLE, T0);
    expect(start(running, T0 + SEC)).toBe(running);
    expect(pause(IDLE, T0)).toBe(IDLE);
  });

  test('a clock that went backwards never takes time away', () => {
    const running = start({ ...IDLE, accumulatedMs: 3 * SEC }, T0);
    expect(elapsed(running, T0 - 10 * SEC)).toBe(3 * SEC);
    expect(pause(running, T0 - 10 * SEC).accumulatedMs).toBe(3 * SEC);
  });

  test('keeps counting across a restart: only the stored start matters', () => {
    const stored = sanitize(JSON.parse(JSON.stringify(start(IDLE, T0))), T0);
    expect(elapsed(stored, T0 + 3600 * SEC)).toBe(3600 * SEC);
  });
});

describe('reset', () => {
  test('clears time and laps, running or not', () => {
    const s = lap(start(IDLE, T0), T0 + SEC);
    expect(reset(s)).toEqual(IDLE);
    expect(reset(pause(s, T0 + 2 * SEC))).toEqual(IDLE);
  });
  test('on an idle stopwatch changes nothing', () => {
    expect(reset(IDLE)).toBe(IDLE);
  });
});

describe('lap', () => {
  test('records total elapsed; rows are newest first with splits', () => {
    let s = start(IDLE, T0);
    s = lap(s, T0 + 10 * SEC);
    s = lap(s, T0 + 25 * SEC);
    expect(s.laps).toEqual([10 * SEC, 25 * SEC]);
    expect(lapRows(s)).toEqual([
      { n: 2, splitMs: 15 * SEC, totalMs: 25 * SEC },
      { n: 1, splitMs: 10 * SEC, totalMs: 10 * SEC },
    ]);
  });

  test('does nothing while stopped', () => {
    const paused = pause(start(IDLE, T0), T0 + SEC);
    expect(lap(paused, T0 + 2 * SEC)).toBe(paused);
    expect(lap(IDLE, T0)).toBe(IDLE);
  });

  test('stops at the cap', () => {
    let s = start(IDLE, T0);
    for (let i = 1; i <= MAX_LAPS + 5; i += 1) s = lap(s, T0 + i * SEC);
    expect(s.laps).toHaveLength(MAX_LAPS);
    expect(lap(s, T0 + 999 * SEC)).toBe(s);
  });

  test('a backwards clock cannot make a negative split', () => {
    let s = lap(start(IDLE, T0), T0 + 10 * SEC);
    s = lap(s, T0 + 4 * SEC);
    expect(s.laps).toEqual([10 * SEC, 10 * SEC]);
    expect(lapRows(s)[0].splitMs).toBe(0);
  });
});

describe('sanitize', () => {
  test('anything that is not an object becomes idle', () => {
    for (const raw of [undefined, null, 'x', 7, []]) expect(sanitize(raw, T0)).toEqual(IDLE);
  });

  test('a good state passes through unchanged', () => {
    const s: StopwatchState = { running: true, startedAt: T0, accumulatedMs: 1234, laps: [500, 900] };
    expect(sanitize(s, T0)).toEqual(s);
  });

  test('running with no usable start is treated as stopped', () => {
    expect(sanitize({ running: true, startedAt: 'yesterday', accumulatedMs: 2000, laps: [] }, T0)).toEqual({
      running: false,
      startedAt: null,
      accumulatedMs: 2000,
      laps: [],
    });
  });

  test('a run dated in the future starts now, so it keeps counting', () => {
    const s = sanitize({ running: true, startedAt: T0 + 86_400 * SEC, accumulatedMs: 5 * SEC, laps: [] }, T0);
    expect(s).toEqual({ running: true, startedAt: T0, accumulatedMs: 5 * SEC, laps: [] });
    expect(elapsed(s, T0)).toBe(5 * SEC);
    expect(elapsed(s, T0 + 3 * SEC)).toBe(8 * SEC);
    // A start in the past is left alone.
    expect(sanitize({ running: true, startedAt: T0 - 9 * SEC, accumulatedMs: 0, laps: [] }, T0).startedAt).toBe(T0 - 9 * SEC);
  });

  test('drops a stale start, bad numbers and bad laps; orders and caps laps', () => {
    const many = Array.from({ length: 150 }, (_, i) => i * 10);
    const s = sanitize({ running: false, startedAt: T0, accumulatedMs: -5, laps: [30, 'a', NaN, -1, 10, null, ...many] }, T0);
    expect(s.running).toBe(false);
    expect(s.startedAt).toBeNull();
    expect(s.accumulatedMs).toBe(0);
    expect(s.laps).toHaveLength(MAX_LAPS);
    expect([...s.laps].sort((a, b) => a - b)).toEqual(s.laps);
    expect(sanitize({ running: false, accumulatedMs: Infinity, laps: 'none' }, T0)).toEqual(IDLE);
  });
});

describe('formatting', () => {
  test('formatElapsed: mm:ss.cc under an hour, hh:mm:ss from an hour', () => {
    expect(formatElapsed(0)).toBe('00:00.00');
    expect(formatElapsed(9)).toBe('00:00.00');
    expect(formatElapsed(1234)).toBe('00:01.23');
    expect(formatElapsed(59 * 60_000 + 59_999)).toBe('59:59.99');
    expect(formatElapsed(3_600_000)).toBe('01:00:00');
    expect(formatElapsed(25 * 3_600_000 + 61_000)).toBe('25:01:01');
    expect(formatElapsed(-50)).toBe('00:00.00');
    expect(formatElapsed(NaN)).toBe('00:00.00');
  });

  test('formatClock: m:ss, then h:mm:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(83_999)).toBe('1:23');
    expect(formatClock(3_600_000 + 62_000)).toBe('1:01:02');
    expect(formatClock(-1)).toBe('0:00');
  });
});
