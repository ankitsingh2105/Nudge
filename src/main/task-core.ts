/**
 * Task lifecycle, pure and Electron-free so it is unit tested directly. The
 * store, timer and notifications live in tasks.ts.
 *
 * A task is scheduled (optionally with a start time that nudges you to begin),
 * becomes active with an end window when you start it, and is done when you
 * mark it. collectDue decides which reminders to fire, flipping the per-task
 * nudge flags so a reminder fires once, not every tick.
 */
import type { Task, TaskDue } from '../shared/types';

export function newTask(id: string, title: string, startAt: number | null, now: number): Task {
  return {
    id,
    title: title.trim(),
    startAt,
    status: 'scheduled',
    endAt: null,
    startNudged: false,
    endNudged: false,
    createdAt: now,
    completedAt: null,
  };
}

export function startTask(task: Task, durationMs: number, now: number): Task {
  return { ...task, status: 'active', endAt: now + durationMs, endNudged: false };
}

/** Extend the current work window from now, and re-arm the end nudge. */
export function extendTask(task: Task, durationMs: number, now: number): Task {
  return { ...task, status: 'active', endAt: now + durationMs, endNudged: false };
}

export function completeTask(task: Task, now: number): Task {
  return { ...task, status: 'done', completedAt: now };
}

export function collectDue(tasks: Task[], now: number): { due: TaskDue[]; tasks: Task[] } {
  const due: TaskDue[] = [];
  const next = tasks.map((task) => {
    if (task.status === 'scheduled' && task.startAt !== null && task.startAt <= now && !task.startNudged) {
      const updated = { ...task, startNudged: true };
      due.push({ type: 'start', task: updated });
      return updated;
    }
    if (task.status === 'active' && task.endAt !== null && task.endAt <= now && !task.endNudged) {
      const updated = { ...task, endNudged: true };
      due.push({ type: 'end', task: updated });
      return updated;
    }
    return task;
  });
  return { due, tasks: next };
}
