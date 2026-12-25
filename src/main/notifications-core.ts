/**
 * Notification merging and new-item detection. Pure — no Electron — so it is
 * unit-tested directly and the poller just wires it up.
 *
 * "What is new" is a per-source high-water mark, not a feed diff: opening the
 * panel or re-fetching must never suppress the next alert. On first run (a null
 * mark) each source baselines to its newest existing item so a backlog does not
 * all fire at once. Mirrors digistay-desktop/alerts.ts, keyed per source.
 */
import { NOTIF_SOURCES } from '../shared/types';
import type { HighWaterMarks, Notification, NotifSource } from '../shared/types';

/**
 * Drop time-stream items older than the recency window: Slack mentions/DMs and
 * ClickUp mentions, where "only the last week" makes sense. Assigned tasks are a
 * live to-do list, not a stream — a still-open task stays however old it is — so
 * `clickup_assigned` is exempt (completed ones are filtered at the source).
 */
export function filterRecent(items: Notification[], nowMs: number, windowMs: number): Notification[] {
  const cutoff = nowMs - windowMs;
  return items.filter((item) => item.source === 'clickup_assigned' || item.tsMs >= cutoff);
}

/** Dedupe by id (first seen wins) and sort newest-first. */
export function mergeAndSort(lists: Notification[][]): Notification[] {
  const byId = new Map<string, Notification>();
  for (const list of lists) {
    for (const item of list) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
  }
  return [...byId.values()].sort((a, b) => b.tsMs - a.tsMs);
}

/** The newest tsMs among items of a given source, or null if there are none. */
function maxTsFor(items: Notification[], source: NotifSource): number | null {
  let max: number | null = null;
  for (const item of items) {
    if (item.source === source && (max === null || item.tsMs > max)) max = item.tsMs;
  }
  return max;
}

export function detectFresh(
  items: Notification[],
  marks: HighWaterMarks,
): { fresh: Notification[]; marks: HighWaterMarks } {
  const nextMarks: HighWaterMarks = { ...marks };
  const fresh: Notification[] = [];

  for (const source of NOTIF_SOURCES) {
    const mark = marks[source];
    const srcMax = maxTsFor(items, source);

    if (mark === null) {
      // First run for this source: baseline to its newest item, announce none.
      if (srcMax !== null) nextMarks[source] = srcMax;
      continue;
    }

    for (const item of items) {
      if (item.source === source && item.tsMs > mark) fresh.push(item);
    }
    if (srcMax !== null && srcMax > mark) nextMarks[source] = srcMax;
  }

  fresh.sort((a, b) => b.tsMs - a.tsMs);
  return { fresh, marks: nextMarks };
}

/** Slack items from muted channels removed; everything else (ClickUp, DMs, other channels) kept. */
export function dropMutedChannels(items: Notification[], mutedChannelIds: string[]): Notification[] {
  if (mutedChannelIds.length === 0) return items;
  const muted = new Set(mutedChannelIds);
  return items.filter((n) => !(n.reply.kind === 'slack' && muted.has(n.reply.channel)));
}
