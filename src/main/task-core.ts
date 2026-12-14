/**
 * Task lifecycle, pure and Electron-free so it is unit tested directly.
 *
 * A timed task auto-starts when its start time arrives and then NAGS: it says
 * hi up to MAX_NUDGES times, NAG_GAP_MS apart, until you acknowledge. The same
 * nag runs again when the work session ends. A task with no start time is a
 * plain to-do you start by hand. The store, timer and notifications live in
 * tasks.ts.
 */
import type { Task, TaskDue } from '../shared/types';

export const NAG_GAP_MS = 20_000; // ~20s between his — keeps nagging, feels continuous
export const MAX_NUDGES = 30; // safety cap (~10 min) so it never pings forever if you walked away

export function newTask(id: string, title: string, startAt: number | null, durationMs: number, now: number): Task {
  return {
    id,
    title: title.trim(),
    startAt,
    durationMs,
    status: 'scheduled',
    endAt: null,
    startNudges: 0,
    startAcked: false,
    endNudges: 0,
    endAcked: false,
    lastNudgeAt: null,
    createdAt: now,
    completedAt: null,
  };
}

/** Manual start (a no-time to-do, or starting early). Suppresses the start nag. */
export function startTask(task: Task, durationMs: number, now: number): Task {
  return {
    ...task,
    status: 'active',
    endAt: now + durationMs,
    startAcked: true,
    endNudges: 0,
    endAcked: false,
    lastNudgeAt: null,
  };
}

/** Reopen the work window from now and re-arm the end nag. */
export function extendTask(task: Task, durationMs: number, now: number): Task {
  return { ...task, status: 'active', endAt: now + durationMs, endNudges: 0, endAcked: false, lastNudgeAt: null };
}

export function completeTask(task: Task, now: number): Task {
  return { ...task, status: 'done', completedAt: now };
}

/** Acknowledge whichever nag is currently live (end if the window is up, else start). */
export function ackTask(task: Task, now: number): Task {
  if (task.status === 'active' && task.endAt !== null && task.endAt <= now && !task.endAcked) {
    return { ...task, endAcked: true };
  }
  return { ...task, startAcked: true };
}

function gapOk(task: Task, now: number): boolean {
  return task.lastNudgeAt === null || now - task.lastNudgeAt >= NAG_GAP_MS;
}

export function collectDue(tasks: Task[], now: number): { due: TaskDue[]; tasks: Task[] } {
  const due: TaskDue[] = [];
  const next = tasks.map((task) => {
    let t = task;

    // Auto-start a timed task the moment its time arrives.
    if (t.status === 'scheduled' && t.startAt !== null && t.startAt <= now) {
      t = { ...t, status: 'active', endAt: now + t.durationMs };
    }

    // Start nag: fires until acknowledged or capped, independent of auto-start.
    const startPending = t.startAt !== null && t.startAt <= now && !t.startAcked && t.startNudges < MAX_NUDGES;
    if (startPending && gapOk(t, now)) {
      t = { ...t, startNudges: t.startNudges + 1, lastNudgeAt: now };
      due.push({ type: 'start', task: t });
      return t;
    }

    // End nag: fires when the work session is up.
    const endPending =
      t.status === 'active' && t.endAt !== null && t.endAt <= now && !t.endAcked && t.endNudges < MAX_NUDGES;
    if (endPending && gapOk(t, now)) {
      t = { ...t, endNudges: t.endNudges + 1, lastNudgeAt: now };
      due.push({ type: 'end', task: t });
      return t;
    }

    return t;
  });
  return { due, tasks: next };
}
