/**
 * The poll step, pure and Electron-free so it can be unit tested. It fetches
 * the three sources, merges them, decides what is fresh against the stored
 * high-water marks, and reports re-auth per source. The timer, OS notification
 * and credential wiring live in poller.ts.
 */
import { mergeAndSort, detectFresh } from './notifications-core';
import type { HighWaterMarks, Notification } from '../shared/types';
import type { InboxResult } from './clickup';

/** A source either returns its items or signals that its creds need re-auth. */
export type SourceResult = Notification[] | { reauth: true };

export interface PollSources {
  slack: () => Promise<SourceResult>;
  assigned: () => Promise<Notification[]>;
  inbox: () => Promise<InboxResult>;
}

export interface PollStore {
  getMarks: () => HighWaterMarks;
  setMarks: (marks: HighWaterMarks) => void;
}

export interface PollResult {
  all: Notification[];
  fresh: Notification[];
  reauth: { inbox: boolean; slack: boolean };
  unread: number;
}

async function safeAssigned(fn: () => Promise<Notification[]>): Promise<Notification[]> {
  try {
    return await fn();
  } catch {
    // A thrown assigned fetch is a transient failure, not re-auth (the pk_
    // token rarely expires); a failed cycle simply shows nothing new.
    return [];
  }
}

/**
 * Whether the poller should (re)resolve the Slack/ClickUp identities this tick.
 * It caches a result only once BOTH identities actually resolved, so a
 * transient failure at launch (offline, a DNS blip, a one-off 5xx) is retried
 * on the next tick instead of being cached as "null forever".
 */
export function shouldResolveIdentities(
  resolvedFor: string | null,
  fingerprint: string,
  hasSlack: boolean,
  hasClickup: boolean,
): boolean {
  return resolvedFor !== fingerprint || !hasSlack || !hasClickup;
}

export async function pollOnce(sources: PollSources, store: PollStore): Promise<PollResult> {
  let slackItems: Notification[] = [];
  let slackReauth = false;
  try {
    const slack = await sources.slack();
    if (Array.isArray(slack)) slackItems = slack;
    else slackReauth = true;
  } catch {
    slackItems = [];
  }

  let inboxItems: Notification[] = [];
  let inboxReauth = false;
  try {
    const inbox = await sources.inbox();
    if ('reauth' in inbox) inboxReauth = true;
    else inboxItems = inbox.items;
  } catch {
    inboxItems = [];
  }

  const assignedItems = await safeAssigned(sources.assigned);

  const all = mergeAndSort([slackItems, inboxItems, assignedItems]);
  const { fresh, marks } = detectFresh(all, store.getMarks());
  store.setMarks(marks);

  return {
    all,
    fresh,
    reauth: { inbox: inboxReauth, slack: slackReauth },
    unread: all.length,
  };
}
