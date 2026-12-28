/**
 * What the floating widget says, and when the trending reminder is due.
 *
 * Every alert puts one short line next to the badge so the corner of the screen
 * tells you WHAT happened, not just that something did; clicking the badge then
 * opens the panel on the matching tab.
 */
import { localDayKey, startOfLocalDay } from './calendar-core';
import type { NotifSource } from './types';

export type AlertKind = 'meeting' | 'task' | 'slack' | 'clickup' | 'trending' | 'news';
export const ALERT_KINDS: AlertKind[] = ['meeting', 'task', 'slack', 'clickup', 'trending', 'news'];

export const SAYS: Record<AlertKind, string> = {
  meeting: 'hi! you have a meet to join',
  task: 'hi! you have a task reminder',
  slack: 'hi! you have a new Slack notification',
  clickup: 'hi! you have a new ClickUp notification',
  trending: 'hi! time to check trending repos',
  news: 'hi! your AI news is ready',
};

/** The panel tab that goes with each kind of alert. */
export const VIEW_FOR: Record<AlertKind, string> = {
  meeting: 'calendar',
  task: 'tasks',
  slack: 'slack',
  clickup: 'clickup',
  trending: 'github',
  news: 'news',
};

/** The line for a poll that brought new feed items, or null if it brought none. */
export function feedAlert(sources: NotifSource[]): { text: string; view: string } | null {
  const slack = sources.includes('slack');
  const clickup = sources.some((s) => s !== 'slack');
  if (slack && clickup) return { text: 'hi! you have new Slack and ClickUp notifications', view: VIEW_FOR.slack };
  if (slack) return { text: SAYS.slack, view: VIEW_FOR.slack };
  if (clickup) return { text: SAYS.clickup, view: VIEW_FOR.clickup };
  return null;
}

/** "10:00, 11:00" → minutes after local midnight. Anything unreadable is dropped. */
export function parseSlots(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(',')) {
    const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(part);
    if (m === null) continue;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 24 && min < 60) out.push(h * 60 + min);
  }
  return out;
}

/**
 * Whether a daily reminder is due now. `slots` are minutes after local
 * midnight. Returns the key of the slot to fire (and remember), or null.
 *
 * A slot stays due for `graceMs` after its time, so a Mac that was asleep at
 * 10:00 still reminds you at 10:10 — but not at 3 pm.
 */
export function reminderDue(now: number, lastFired: string | null, slots: number[], graceMs: number): string | null {
  const midnight = startOfLocalDay(now);
  let due: number | null = null;
  for (const slot of slots) {
    const start = midnight + slot * 60_000;
    if (now >= start && now < start + graceMs && (due === null || slot > due)) due = slot;
  }
  if (due === null) return null;
  const key = `${localDayKey(now)}@${due}`;
  return key === lastFired ? null : key;
}
