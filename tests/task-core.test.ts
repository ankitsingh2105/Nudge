import { describe, expect, test } from 'vitest';
import { newTask, startTask, extendTask, completeTask, ackTask, collectDue, NAG_GAP_MS, MAX_NUDGES } from '../src/main/task-core';

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const HALF_HOUR = 30 * MIN;

describe('newTask', () => {
  test('is scheduled with its duration and zeroed nag state', () => {
    const t = newTask('t1', '  Write  ', T0 + 10 * MIN, HALF_HOUR, T0);
    expect(t).toEqual({
      id: 't1',
      title: 'Write',
      startAt: T0 + 10 * MIN,
      durationMs: HALF_HOUR,
      status: 'scheduled',
      endAt: null,
      startNudges: 0,
      startAcked: false,
      endNudges: 0,
      endAcked: false,
      lastNudgeAt: null,
      createdAt: T0,
      completedAt: null,
    });
  });
});

describe('collectDue — auto-start + start nag', () => {
  test('auto-starts a timed task at its time and fires the first hi', () => {
    const t = newTask('t1', 'x', T0, HALF_HOUR, T0);
    const { due, tasks } = collectDue([t], T0 + 1);
    expect(due).toEqual([{ type: 'start', task: expect.objectContaining({ id: 't1' }) }]);
    expect(tasks[0].status).toBe('active');
    expect(tasks[0].endAt).toBe(T0 + 1 + HALF_HOUR);
    expect(tasks[0].startNudges).toBe(1);
    expect(tasks[0].lastNudgeAt).toBe(T0 + 1);
  });

  test('respects the 1-minute gap between his', () => {
    const first = collectDue([newTask('t1', 'x', T0, HALF_HOUR, T0)], T0).tasks;
    expect(collectDue(first, T0 + 30_000).due).toEqual([]); // < gap
    const second = collectDue(first, T0 + NAG_GAP_MS).due;
    expect(second).toHaveLength(1);
  });

  test('stops after MAX_NUDGES even without an ack', () => {
    let tasks = [newTask('t1', 'x', T0, HALF_HOUR, T0)];
    let fires = 0;
    for (let i = 0; i < MAX_NUDGES + 2; i++) {
      const r = collectDue(tasks, T0 + i * NAG_GAP_MS);
      fires += r.due.length;
      tasks = r.tasks;
    }
    expect(fires).toBe(MAX_NUDGES);
  });

  test('acknowledging stops the start nag immediately', () => {
    const started = collectDue([newTask('t1', 'x', T0, HALF_HOUR, T0)], T0).tasks;
    const acked = [ackTask(started[0], T0 + 5_000)];
    expect(acked[0].startAcked).toBe(true);
    expect(collectDue(acked, T0 + NAG_GAP_MS).due).toEqual([]);
  });
});

describe('collectDue — end nag', () => {
  test('fires a hi when the work session runs out, up to the ack', () => {
    const active = startTask(newTask('t1', 'x', null, HALF_HOUR, T0), HALF_HOUR, T0);
    const r1 = collectDue([active], T0 + HALF_HOUR + 1);
    expect(r1.due).toEqual([{ type: 'end', task: expect.objectContaining({ id: 't1' }) }]);
    expect(r1.tasks[0].endNudges).toBe(1);
    const acked = [ackTask(r1.tasks[0], T0 + HALF_HOUR + 2)];
    expect(acked[0].endAcked).toBe(true);
    expect(collectDue(acked, T0 + HALF_HOUR + NAG_GAP_MS).due).toEqual([]);
  });
});

describe('manual + extend', () => {
  test('manual startTask activates it and suppresses the start nag', () => {
    const t = startTask(newTask('t1', 'x', null, HALF_HOUR, T0), HALF_HOUR, T0);
    expect(t.status).toBe('active');
    expect(t.startAcked).toBe(true);
  });

  test('extend reopens the window and re-arms the end nag', () => {
    const ended = { ...startTask(newTask('t1', 'x', null, HALF_HOUR, T0), HALF_HOUR, T0), endNudges: 2, endAcked: true };
    const ext = extendTask(ended, 15 * MIN, T0 + 40 * MIN);
    expect(ext.endAt).toBe(T0 + 40 * MIN + 15 * MIN);
    expect(ext.endNudges).toBe(0);
    expect(ext.endAcked).toBe(false);
  });

  test('completeTask marks it done', () => {
    expect(completeTask(newTask('t1', 'x', null, HALF_HOUR, T0), T0 + 5).status).toBe('done');
  });
});
