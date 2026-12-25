/**
 * The poll step, pure and Electron-free so it can be unit tested. It fetches
 * the sources, merges them, decides what is fresh, and reports per source
 * whether the fetch worked and whether it needs re-auth. The timer, OS
 * notification and credential wiring live in poller.ts.
 *
 * "Fresh" means two different things:
 *  - Slack messages and ClickUp mentions are time streams → a per-source
 *    high-water mark (newest timestamp already announced).
 *  - Assigned tasks are a to-do list → a task is fresh the first time its id
 *    shows up. Its timestamp is `date_updated`, which moves on every edit, so a
 *    high-water mark would re-announce a task each time anyone touched it.
 */
import { mergeAndSort, detectFresh, filterRecent } from './notifications-core';
import { RECENT_WINDOW_MS } from '../shared/config';
import type { HighWaterMarks, Notification, NotifSource } from '../shared/types';
import type { InboxResult } from './clickup';

/** A source either returns its items or signals that its creds need re-auth. */
export type SourceResult = Notification[] | { reauth: true };

export interface PollSources {
  slack: () => Promise<SourceResult>;
  /** Throws on failure — a failed fetch must not look like "nothing assigned". */
  assigned: () => Promise<Notification[]>;
  /** The private web-inbox route for mentions (optional, needs session creds). */
  inbox: () => Promise<InboxResult>;
  /** Mentions found by scanning comments with the official API. */
  mentions?: () => Promise<Notification[]>;
}

export interface PollStore {
  getMarks: () => HighWaterMarks;
  setMarks: (marks: HighWaterMarks) => void;
  /** Ids of assigned tasks already announced, or null before the first good fetch. */
  getSeenAssigned: () => string[] | null;
  setSeenAssigned: (ids: string[]) => void;
}

export interface PollResult {
  all: Notification[];
  fresh: Notification[];
  reauth: { inbox: boolean; slack: boolean };
  /** Whether each source's fetch actually succeeded this cycle. */
  ok: { slack: boolean; mentions: boolean; assigned: boolean };
  unread: number;
}

/** Remembered assigned-task ids are capped so the store cannot grow forever. */
const SEEN_CAP = 2000;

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

export async function pollOnce(sources: PollSources, store: PollStore, now: number = Date.now()): Promise<PollResult> {
  let slackItems: Notification[] = [];
  let slackReauth = false;
  let slackOk = false;
  try {
    const slack = await sources.slack();
    if (Array.isArray(slack)) {
      slackItems = slack;
      slackOk = true;
    } else {
      slackReauth = true;
    }
  } catch {
    slackItems = [];
  }

  let inboxItems: Notification[] = [];
  let inboxReauth = false;
  let inboxOk = false;
  try {
    const inbox = await sources.inbox();
    if ('reauth' in inbox) {
      inboxReauth = true;
    } else {
      inboxItems = inbox.items;
      inboxOk = true;
    }
  } catch {
    inboxItems = [];
  }

  let mentionItems: Notification[] = [];
  let mentionsOk = false;
  if (sources.mentions) {
    try {
      mentionItems = await sources.mentions();
      mentionsOk = true;
    } catch {
      mentionItems = [];
    }
  }

  let assignedItems: Notification[] = [];
  let assignedOk = false;
  try {
    assignedItems = await sources.assigned();
    assignedOk = true;
  } catch {
    assignedItems = [];
  }

  // Clamp the streams to the recency window before anything else sees them,
  // so stale items neither show in the feed nor seed the high-water marks.
  const all = filterRecent(
    mergeAndSort([slackItems, inboxItems, mentionItems, assignedItems]),
    now,
    RECENT_WINDOW_MS,
  );

  // --- Streams: high-water marks ---
  const streams = all.filter((item) => item.source !== 'clickup_assigned');
  const { fresh, marks } = detectFresh(streams, store.getMarks());
  // A source that answered with NOTHING on its first run still baselines, to
  // now. Otherwise its mark stays null and the first real message is swallowed
  // as "the baseline" instead of being announced.
  const answered: [NotifSource, boolean][] = [
    ['slack', slackOk],
    ['clickup_mention', mentionsOk || inboxOk],
  ];
  for (const [source, ok] of answered) {
    if (ok && marks[source] === null) marks[source] = now;
  }
  store.setMarks(marks);

  // --- Assigned: first sighting of a task id ---
  if (assignedOk) {
    const seen = store.getSeenAssigned();
    const known = new Set(seen ?? []);
    if (seen !== null) {
      for (const item of assignedItems) {
        if (!known.has(item.id)) fresh.push(item);
      }
    }
    for (const item of assignedItems) known.add(item.id);
    store.setSeenAssigned([...known].slice(-SEEN_CAP));
  }

  fresh.sort((a, b) => b.tsMs - a.tsMs);
  return {
    all,
    fresh,
    reauth: { inbox: inboxReauth, slack: slackReauth },
    ok: { slack: slackOk, mentions: mentionsOk || inboxOk, assigned: assignedOk },
    unread: all.length,
  };
}
