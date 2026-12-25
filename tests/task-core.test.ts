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

  test('respects the gap between his', () => {
    const first = collectDue([newTask('t1', 'x', T0, HALF_HOUR, T0)], T0).tasks;
    expect(collectDue(first, T0 + NAG_GAP_MS / 2).due).toEqual([]); // < gap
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

import { snoozeTask } from '../src/main/task-core';

describe('snoozeTask', () => {
  const T = 1_800_000_000_000;
  test('a ringing start alarm is pushed back and rings again at the new time', () => {
    const ringing = collectDue([newTask('1', 'write report', T, 3_600_000, T - 10_000)], T).tasks[0];
    expect(ringing.startNudges).toBe(1);

    const snoozed = snoozeTask(ringing, 300_000, T + 5_000);
    expect(snoozed).toMatchObject({ status: 'scheduled', startAt: T + 305_000, startNudges: 0, startAcked: false, endAt: null });

    expect(collectDue([snoozed], T + 60_000).due).toEqual([]); // quiet while snoozed
    expect(collectDue([snoozed], T + 305_000).due.map((d) => d.type)).toEqual(['start']);
  });

  test('a ringing end alarm re-opens the work window instead', () => {
    const active = startTask(newTask('1', 'write report', null, 60_000, T), 60_000, T);
    const snoozed = snoozeTask(active, 300_000, T + 61_000);
    expect(snoozed).toMatchObject({ status: 'active', endAt: T + 361_000, endNudges: 0, endAcked: false });
  });
});

describe('a finished task is silent', () => {
  const T = 1_800_000_000_000;

  test('marking a ringing start alarm done stops it, without a separate acknowledge', () => {
    const ringing = collectDue([newTask('1', 'opo', T, 3_600_000, T - 10_000)], T).tasks[0];
    const done = completeTask(ringing, T + 5_000);

    for (const later of [T + NAG_GAP_MS, T + 5 * NAG_GAP_MS, T + 3_600_000 + NAG_GAP_MS]) {
      const result = collectDue([done], later);
      expect(result.due).toEqual([]);
      expect(result.tasks[0]).toEqual(done); // untouched: no nudge counted, not re-activated
    }
  });

  test('marking a task done before its time means it never rings', () => {
    const done = completeTask(newTask('1', 'opo', T + 60_000, 3_600_000, T), T + 1_000);
    const result = collectDue([done], T + 120_000);
    expect(result.due).toEqual([]);
    expect(result.tasks[0].status).toBe('done');
  });
});

import { editTask } from '../src/main/task-core';

describe('editTask', () => {
  const T = 1_800_000_000_000;
  const HOUR = 3_600_000;

  test('renames a task, trimmed, and changes nothing else', () => {
    const task = newTask('1', 'earger loading', null, HOUR, T);
    expect(editTask(task, { title: '  eager loading ' })).toEqual({ ...task, title: 'eager loading' });
  });

  test('an empty title keeps the old one', () => {
    const task = newTask('1', 'keep me', null, HOUR, T);
    expect(editTask(task, { title: '   ' }).title).toBe('keep me');
  });

  test('a plain to-do given a time rings at that time', () => {
    const edited = editTask(newTask('1', 'x', null, HOUR, T), { startAt: T + 600_000 });
    expect(edited.startAt).toBe(T + 600_000);
    expect(collectDue([edited], T + 599_000).due).toEqual([]);
    expect(collectDue([edited], T + 600_000).due.map((d) => d.type)).toEqual(['start']);
  });

  test('moving the time re-arms the alarm for the new time', () => {
    const task = { ...newTask('1', 'x', T + 60_000, HOUR, T), startNudges: 3, startAcked: true, lastNudgeAt: T };
    const edited = editTask(task, { startAt: T + 900_000 });
    expect(edited).toMatchObject({ startAt: T + 900_000, startNudges: 0, startAcked: false, lastNudgeAt: null });
  });

  test('removing the time makes it a plain to-do that never rings', () => {
    const edited = editTask(newTask('1', 'x', T + 60_000, HOUR, T), { startAt: null });
    expect(edited.startAt).toBeNull();
    expect(collectDue([edited], T + 10 * HOUR)).toEqual({ due: [], tasks: [edited] });
  });

  test('saving the same time does not reset an alarm already answered', () => {
    const task = { ...newTask('1', 'x', T + 60_000, HOUR, T), startNudges: 2, startAcked: true };
    expect(editTask(task, { title: 'y', startAt: T + 60_000 })).toEqual({ ...task, title: 'y' });
  });

  test('changes the session length of a task that has not started', () => {
    expect(editTask(newTask('1', 'x', null, HOUR, T), { durationMs: 2 * HOUR }).durationMs).toBe(2 * HOUR);
  });

  test('a running task can be renamed, but its time and session are left alone', () => {
    const active = startTask(newTask('1', 'x', null, HOUR, T), HOUR, T);
    const edited = editTask(active, { title: 'y', startAt: T + 5 * HOUR, durationMs: 2 * HOUR });
    expect(edited).toEqual({ ...active, title: 'y' });
  });

  test('a finished task can be renamed and stays finished and silent', () => {
    const done = completeTask(newTask('1', 'x', T + 60_000, HOUR, T), T + 1);
    const edited = editTask(done, { title: 'y', startAt: T + 120_000 });
    expect(edited).toEqual({ ...done, title: 'y' });
    expect(collectDue([edited], T + 10 * HOUR).due).toEqual([]);
  });
});
