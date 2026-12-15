/**
 * The poll loop and its wiring. Resolves the Slack/ClickUp identities once,
 * binds the three sources to the current credentials, runs pollOnce on a timer,
 * fires the onNotifs seam, and raises an OS notification for fresh items.
 *
 * The loop reads credentials and settings each tick, so saving new creds or
 * changing the interval is picked up without a restart (Task 7's settings
 * handler also calls restartPollLoop for an immediate effect).
 */
import { Notification as ElectronNotification } from 'electron';
import { pollOnce, shouldResolveIdentities } from './poller-core';
import type { PollSources, PollStore, PollResult } from './poller-core';
import { loadCredentials } from './creds';
import { fetchSlackNotifications, resolveSlackSelf } from './slack';
import type { SlackSelf } from './slack';
import { fetchAssigned, fetchInboxMentions, resolveClickupSelfId } from './clickup';
import { getSettings } from './settings';
import { JsonStore } from './store';
import { POLL_SECONDS_FLOOR } from '../shared/config';
import type { Credentials, HighWaterMarks, Notification } from '../shared/types';

const EMPTY_MARKS: HighWaterMarks = { slack: null, clickup_mention: null, clickup_assigned: null };
const marksStore = new JsonStore<{ marks?: HighWaterMarks }>('pulse-marks');

const markStore: PollStore = {
  getMarks: () => ({ ...EMPTY_MARKS, ...(marksStore.get('marks') ?? {}) }),
  setMarks: (marks) => marksStore.set('marks', marks),
};

type NotifsListener = (fresh: Notification[], unread: number, reauth: PollResult['reauth']) => void;
let listener: NotifsListener | null = null;
export function onNotifs(fn: NotifsListener): void {
  listener = fn;
}

let timer: NodeJS.Timeout | null = null;

// The most recent merged feed, so the panel can ask for it on open without
// waiting for the next tick.
let lastAll: Notification[] = [];
export function getLastFeed(): Notification[] {
  return lastAll;
}

// Resolved identities, cached until the credentials change.
let slackSelf: SlackSelf | null = null;
let clickupSelfId: string | null = null;
let resolvedFor: string | null = null;

async function ensureIdentities(creds: Credentials): Promise<void> {
  // A blank token means that service is simply off — never resolve it, and it
  // must not hold back caching or block the other service.
  const needSlack = creds.slackToken.trim() !== '';
  const needClickup = creds.clickupToken.trim() !== '';
  const fingerprint = `${creds.slackToken}|${creds.clickupToken}`;
  const slackOk = () => !needSlack || slackSelf !== null;
  const clickupOk = () => !needClickup || clickupSelfId !== null;

  if (!shouldResolveIdentities(resolvedFor, fingerprint, slackOk(), clickupOk())) return;

  // The credentials changed: drop stale identities before re-resolving.
  if (resolvedFor !== fingerprint) {
    slackSelf = null;
    clickupSelfId = null;
    resolvedFor = null;
  }
  // Resolve only what is needed and still missing (a transient failure leaves it
  // null and retries next tick; a success is cached below).
  if (needSlack && slackSelf === null) {
    try {
      slackSelf = await resolveSlackSelf(creds.slackToken);
    } catch {
      slackSelf = null;
    }
  }
  if (needClickup && clickupSelfId === null) {
    try {
      clickupSelfId = await resolveClickupSelfId(creds.clickupToken);
    } catch {
      clickupSelfId = null;
    }
  }
  // Cache once everything needed is satisfied, so a failed resolve is retried.
  if (slackOk() && clickupOk()) resolvedFor = fingerprint;
}

function buildSources(creds: Credentials): PollSources {
  return {
    slack: async () => (slackSelf ? fetchSlackNotifications(creds.slackToken, slackSelf) : []),
    assigned: async () => (clickupSelfId ? fetchAssigned(creds.clickupToken, clickupSelfId) : []),
    inbox: async () => (creds.clickupInbox ? fetchInboxMentions(creds.clickupInbox) : { items: [] }),
  };
}

function announce(fresh: Notification[]): void {
  if (fresh.length === 0 || !getSettings().osNotification) return;
  if (!ElectronNotification.isSupported()) return;
  const newest = fresh[0];
  try {
    new ElectronNotification({ title: newest.title, body: newest.preview.slice(0, 180) }).show();
  } catch {
    // A missing notification centre must never break the poll.
  }
}

async function tick(): Promise<void> {
  const creds = loadCredentials();
  if (creds === null) {
    listener?.([], 0, { inbox: false, slack: false });
    return;
  }
  await ensureIdentities(creds);
  const result = await pollOnce(buildSources(creds), markStore);
  lastAll = result.all;
  announce(result.fresh);
  listener?.(result.fresh, result.unread, result.reauth);
}

export function startPollLoop(): void {
  stopPollLoop();
  void tick();
  const seconds = Math.max(POLL_SECONDS_FLOOR, getSettings().pollSeconds);
  timer = setInterval(() => void tick(), seconds * 1000);
}

export function stopPollLoop(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

/** Re-resolve identities and restart — called after credentials change. */
export function restartPollLoop(): void {
  resolvedFor = null;
  startPollLoop();
}

/** A one-off poll now (for a "check now" action), without disturbing the timer. */
export async function pollNow(): Promise<void> {
  await tick();
}
