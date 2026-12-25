import { describe, expect, test } from 'vitest';
import { mergeAndSort, detectFresh, filterRecent, dropMutedChannels } from '../src/main/notifications-core';
import type { HighWaterMarks, Notification } from '../src/shared/types';

function note(id: string, source: Notification['source'], tsMs: number): Notification {
  return {
    id,
    source,
    title: id,
    preview: '',
    author: 'someone',
    tsMs,
    openUrl: 'https://example.test/' + id,
    reply: source === 'slack' ? { kind: 'slack', channel: 'C1', threadTs: '1.1' } : { kind: 'clickup', taskId: 't1' },
  };
}

describe('filterRecent', () => {
  const WEEK = 7 * 86_400_000;
  const now = 1_000 * 86_400_000; // a round "today"

  test('clamps streams but exempts assigned tasks regardless of age', () => {
    const items = [
      note('fresh-slack', 'slack', now - 1 * 86_400_000),
      note('edge', 'clickup_mention', now - WEEK), // exactly at the cutoff: kept
      note('stale-mention', 'clickup_mention', now - WEEK - 1), // dropped
      note('old-open-task', 'clickup_assigned', now - 400 * 86_400_000), // a live task: kept
      note('stale-slack', 'slack', now - 30 * 86_400_000), // dropped
    ];
    const kept = filterRecent(items, now, WEEK).map((n) => n.id);
    expect(kept).toEqual(['fresh-slack', 'edge', 'old-open-task']);
  });
});

describe('mergeAndSort', () => {
  test('interleaves sources newest-first and drops a duplicate id', () => {
    const slack = [note('s-old', 'slack', 100), note('dup', 'slack', 400)];
    const clickup = [note('c-mid', 'clickup_assigned', 300), note('dup', 'clickup_assigned', 400)];
    const result = mergeAndSort([slack, clickup]);
    expect(result.map((n) => n.id)).toEqual(['dup', 'c-mid', 's-old']);
  });
});

describe('detectFresh', () => {
  const nullMarks: HighWaterMarks = { slack: null, clickup_mention: null, clickup_assigned: null };

  test('first run baselines each source to its max tsMs and reports nothing fresh', () => {
    const items = [note('s1', 'slack', 100), note('s2', 'slack', 250), note('c1', 'clickup_assigned', 700)];
    const { fresh, marks } = detectFresh(items, nullMarks);
    expect(fresh).toEqual([]);
    expect(marks).toEqual({ slack: 250, clickup_mention: null, clickup_assigned: 700 });
  });

  test('reports items newer than their source mark and advances only that mark', () => {
    const marks: HighWaterMarks = { slack: 250, clickup_mention: null, clickup_assigned: 700 };
    const items = [
      note('s2', 'slack', 250), // at the mark — not fresh
      note('s3', 'slack', 400), // above — fresh
      note('c1', 'clickup_assigned', 700), // at the mark — not fresh
    ];
    const result = detectFresh(items, marks);
    expect(result.fresh.map((n) => n.id)).toEqual(['s3']);
    expect(result.marks).toEqual({ slack: 400, clickup_mention: null, clickup_assigned: 700 });
  });
});

test('a muted Slack channel is dropped; other channels, DMs and ClickUp stay', () => {
  const slack = (id: string, channel: string): Notification =>
    ({ id, source: 'slack', title: '#x', preview: '', author: 'a', tsMs: 1, openUrl: '', reply: { kind: 'slack', channel, threadTs: '1' } }) as Notification;
  const clickup = { ...slack('cu', 'C1'), source: 'clickup_mention', reply: { kind: 'clickup', taskId: 't' } } as unknown as Notification;
  const items = [slack('a', 'C1'), slack('b', 'C2'), slack('dm', 'D9'), clickup];
  expect(dropMutedChannels(items, ['C1']).map((n) => n.id)).toEqual(['b', 'dm', 'cu']);
  expect(dropMutedChannels(items, [])).toBe(items);
});
