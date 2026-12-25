/**
 * Task store + reminder loop. Persists tasks locally, and every tick checks
 * which reminders are due (collectDue), fires the badge wave + a Mac
 * notification for each, and persists the flipped nudge flags so each reminder
 * fires once. Pure lifecycle logic lives in task-core.ts.
 */
import { Notification as ElectronNotification } from 'electron';
import { randomUUID } from 'node:crypto';
import { JsonStore } from './store';
import { ackTask, collectDue, completeTask, editTask, extendTask, newTask, snoozeTask, startTask } from './task-core';
import type { Task, TaskDue, TaskEdit } from '../shared/types';

const store = new JsonStore<{ tasks?: Task[] }>('pulse-tasks');

/** Backfill fields added after a task was first saved, so old stores still load. */
function normalize(t: Partial<Task> & { id: string; title: string }): Task {
  return {
    id: t.id,
    title: t.title,
    startAt: t.startAt ?? null,
    durationMs: typeof t.durationMs === 'number' ? t.durationMs : 60 * 60_000,
    status: t.status ?? 'scheduled',
    endAt: t.endAt ?? null,
    startNudges: t.startNudges ?? 0,
    startAcked: t.startAcked ?? false,
    endNudges: t.endNudges ?? 0,
    endAcked: t.endAcked ?? false,
    lastNudgeAt: t.lastNudgeAt ?? null,
    createdAt: t.createdAt ?? Date.now(),
    completedAt: t.completedAt ?? null,
  };
}

function getTasks(): Task[] {
  return (store.get('tasks') ?? []).map(normalize);
}

function setTasks(tasks: Task[]): Task[] {
  store.set('tasks', tasks);
  return tasks;
}

function update(id: string, fn: (task: Task) => Task): Task[] {
  return setTasks(getTasks().map((t) => (t.id === id ? fn(t) : t)));
}

export function listTasks(): Task[] {
  // Active first, then scheduled, then done; newest within each.
  const rank = { active: 0, scheduled: 1, done: 2 } as const;
  return [...getTasks()].sort((a, b) => rank[a.status] - rank[b.status] || b.createdAt - a.createdAt);
}

export function addTask(title: string, startAt: number | null, durationMs: number): Task[] {
  if (title.trim() === '') return listTasks();
  setTasks([...getTasks(), newTask(randomUUID(), title, startAt, durationMs, Date.now())]);
  return listTasks();
}

export function startTaskById(id: string, durationMs: number): Task[] {
  update(id, (t) => startTask(t, durationMs, Date.now()));
  return listTasks();
}

export function ackTaskById(id: string): Task[] {
  update(id, (t) => ackTask(t, Date.now()));
  return listTasks();
}

export function snoozeTaskById(id: string, ms: number): Task[] {
  update(id, (t) => snoozeTask(t, ms, Date.now()));
  return listTasks();
}

export function extendTaskById(id: string, durationMs: number): Task[] {
  update(id, (t) => extendTask(t, durationMs, Date.now()));
  return listTasks();
}

export function editTaskById(id: string, edit: TaskEdit): Task[] {
  update(id, (t) => editTask(t, edit));
  return listTasks();
}

export function completeTaskById(id: string): Task[] {
  update(id, (t) => completeTask(t, Date.now()));
  return listTasks();
}

export function deleteTaskById(id: string): Task[] {
  setTasks(getTasks().filter((t) => t.id !== id));
  return listTasks();
}

type TaskDueListener = (due: TaskDue[]) => void;
let listener: TaskDueListener | null = null;
export function onTaskDue(fn: TaskDueListener): void {
  listener = fn;
}

function announce(due: TaskDue): void {
  if (!ElectronNotification.isSupported()) return;
  const [title, body] =
    due.type === 'start'
      ? ['⏰ Time to start', due.task.title]
      : ['⏰ Time is up', `${due.task.title} — mark done, or extend?`];
  try {
    // silent:false (the default) plays the system notification sound.
    new ElectronNotification({ title, body, silent: false }).show();
  } catch {
    // A missing notification centre must never break the loop.
  }
}

let timer: NodeJS.Timeout | null = null;

function tick(): void {
  const { due, tasks } = collectDue(getTasks(), Date.now());
  if (due.length === 0) return;
  setTasks(tasks);
  for (const d of due) announce(d);
  listener?.(due);
}

export function startTaskLoop(): void {
  stopTaskLoop();
  tick();
  // Every second: the check is a cheap in-memory scan, and an alarm that lands
  // up to 10s late (the old interval) reads as "the reminder did not fire".
  timer = setInterval(tick, 1000);
}

export function stopTaskLoop(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
}
