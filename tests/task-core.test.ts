import { describe, expect, test } from 'vitest';
import { newTask, startTask, extendTask, completeTask, collectDue } from '../src/main/task-core';

const T0 = 1_700_000_000_000;
const MIN = 60_000;

describe('task lifecycle', () => {
  test('newTask starts scheduled with its start time and no nudges fired', () => {
    const t = newTask('t1', '  Write report  ', T0 + 30 * MIN, T0);
    expect(t).toEqual({
      id: 't1',
      title: 'Write report',
      startAt: T0 + 30 * MIN,
      status: 'scheduled',
      endAt: null,
      startNudged: false,
      endNudged: false,
      createdAt: T0,
      completedAt: null,
    });
  });

  test('startTask makes it active with an end window', () => {
    const t = startTask(newTask('t1', 'x', null, T0), 2 * 60 * MIN, T0 + 5 * MIN);
    expect(t.status).toBe('active');
    expect(t.endAt).toBe(T0 + 5 * MIN + 2 * 60 * MIN);
    expect(t.endNudged).toBe(false);
  });

  test('extendTask resets the end window from now and re-arms the end nudge', () => {
    const active = { ...startTask(newTask('t1', 'x', null, T0), 30 * MIN, T0), endNudged: true };
    const ext = extendTask(active, 15 * MIN, T0 + 40 * MIN);
    expect(ext.endAt).toBe(T0 + 40 * MIN + 15 * MIN);
    expect(ext.endNudged).toBe(false);
    expect(ext.status).toBe('active');
  });

  test('completeTask marks it done with a completion time', () => {
    const done = completeTask(newTask('t1', 'x', null, T0), T0 + 99 * MIN);
    expect(done.status).toBe('done');
    expect(done.completedAt).toBe(T0 + 99 * MIN);
  });
});

describe('collectDue', () => {
  test('fires a start nudge once a scheduled task is due, then not again', () => {
    const tasks = [newTask('t1', 'x', T0, T0)];
    const first = collectDue(tasks, T0 + 1);
    expect(first.due).toEqual([{ type: 'start', task: expect.objectContaining({ id: 't1' }) }]);
    expect(first.tasks[0].startNudged).toBe(true);

    const second = collectDue(first.tasks, T0 + 2);
    expect(second.due).toEqual([]);
  });

  test('fires an end nudge once an active task runs out, then not again', () => {
    const active = startTask(newTask('t1', 'x', null, T0), 10 * MIN, T0);
    const first = collectDue([active], T0 + 11 * MIN);
    expect(first.due).toEqual([{ type: 'end', task: expect.objectContaining({ id: 't1' }) }]);
    expect(first.tasks[0].endNudged).toBe(true);
    expect(collectDue(first.tasks, T0 + 12 * MIN).due).toEqual([]);
  });

  test('does not nudge before the time, or for done tasks', () => {
    const scheduled = newTask('t1', 'x', T0 + 10 * MIN, T0);
    const done = completeTask(newTask('t2', 'y', T0, T0), T0);
    expect(collectDue([scheduled, done], T0 + 1).due).toEqual([]);
  });
});
