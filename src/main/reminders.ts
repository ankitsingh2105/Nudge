/**
 * The daily "go and look at trending" reminder: 10:00 and 11:00, local time.
 * The rule for when it is due lives in shared/widget-says.ts; this is the timer
 * and the memory of which slot already fired (kept on disk, so quitting and
 * reopening Pulse at 10:05 does not ring twice).
 */
import { app } from 'electron';
import { JsonStore } from './store';
import { getSettings } from './settings';
import { log } from './log';
import { parseSlots, reminderDue } from '../shared/widget-says';

const DEFAULT_SLOTS = [10 * 60, 11 * 60];
/** A Mac asleep at the hour still reminds you if it wakes within this long. */
const GRACE_MS = 30 * 60_000;

function slots(): number[] {
  // Development only: other times, so the reminder can be tried without waiting for 10 am.
  const override = app.isPackaged ? [] : parseSlots(process.env.PULSE_TRENDING_AT ?? '');
  return override.length > 0 ? override : DEFAULT_SLOTS;
}

let store: JsonStore<{ trendingFired?: string }> | null = null;
function getStore(): JsonStore<{ trendingFired?: string }> {
  if (store === null) store = new JsonStore<{ trendingFired?: string }>('pulse-reminders');
  return store;
}

let listener: (() => void) | null = null;
export function onTrendingReminder(fn: () => void): void {
  listener = fn;
}

function tick(): void {
  if (!getSettings().trendingReminder) return;
  const key = reminderDue(Date.now(), getStore().get('trendingFired') ?? null, slots(), GRACE_MS);
  if (key === null) return;
  getStore().set('trendingFired', key);
  log('reminder', `trending reminder — ${key}`);
  listener?.();
}

let timer: NodeJS.Timeout | null = null;
export function startReminderLoop(): void {
  if (timer !== null) clearInterval(timer);
  tick();
  timer = setInterval(tick, 10_000);
}
