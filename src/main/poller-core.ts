/**
 * The poll step, pure and Electron-free so it can be unit tested. It fetches
 * the three sources, merges them, decides what is fresh against the stored
 * high-water marks, and reports re-auth per source. The timer, OS notification
 * and credential wiring live in poller.ts.
 */
import { mergeAndSort, detectFresh } from './notifications-core';
import type { HighWaterMarks, Notification } from '../shared/types';
import type { InboxResult } from './clickup';

export interface PollSources {
  slack: () => Promise<Notification[]>;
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

async function safeList(fn: () => Promise<Notification[]>): Promise<{ items: Notification[]; auth: boolean }> {
  try {
    return { items: await fn(), auth: false };
  } catch {
    // A thrown fetch is treated as a transient failure, not re-auth. Slack
    // re-auth detection is added in Task 10 by giving the source an auth signal.
    return { items: [], auth: false };
  }
}

export async function pollOnce(sources: PollSources, store: PollStore): Promise<PollResult> {
  const slack = await safeList(sources.slack);

  let inboxItems: Notification[] = [];
  let inboxReauth = false;
  try {
    const inbox = await sources.inbox();
    if ('reauth' in inbox) inboxReauth = true;
    else inboxItems = inbox.items;
  } catch {
    inboxItems = [];
  }

  const assigned = await safeList(sources.assigned);

  const all = mergeAndSort([slack.items, inboxItems, assigned.items]);
  const { fresh, marks } = detectFresh(all, store.getMarks());
  store.setMarks(marks);

  return {
    all,
    fresh,
    reauth: { inbox: inboxReauth, slack: slack.auth },
    unread: all.length,
  };
}
