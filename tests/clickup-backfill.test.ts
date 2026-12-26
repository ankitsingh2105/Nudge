import { describe, expect, test } from 'vitest';
import { backfillClickup, type BackfillApi } from '../src/main/clickup-backfill';
import { ClickupApiError, type ClickupTask } from '../src/main/clickup';
import type { ClickupComment } from '../src/main/clickup-mentions';
import type { Notification } from '../src/shared/types';

const SINCE = 1_000_000;
const task = (id: string): ClickupTask => ({ id, name: `Task ${id}`, url: `https://app.clickup.com/t/${id}`, date_updated: String(SINCE + 10) });
const tag = (id: string, date: number, replies = 0): ClickupComment => ({
  id,
  date: String(date),
  comment_text: `please look ${id}`,
  comment: [{ type: 'tag', user: { id: 7 } }],
  user: { id: 9, username: 'maya' },
  reply_count: replies,
});

function run(over: Partial<BackfillApi>, done = new Set<string>()) {
  const got: Notification[] = [];
  const finished: string[] = [];
  const api: BackfillApi = {
    tasks: async (_team, _since, _page, assignee) => ({ tasks: assignee ? [task('a1')] : [task('t1'), task('t2')], lastPage: true }),
    comments: async () => [],
    replies: async () => [],
    pause: async () => {},
    ...over,
  };
  const result = backfillClickup(api, '7', ['team'], SINCE, {
    onBatch: (items) => got.push(...items),
    progress: () => {},
    done,
    taskDone: (id) => finished.push(id),
  });
  return { result, got, finished };
}

describe('backfillClickup', () => {
  test('keeps assigned tasks, and comments and replies that tag you inside the window', async () => {
    const { result, got, finished } = run({
      comments: async (taskId) => (taskId === 't1' ? [tag('c1', SINCE + 5, 1), tag('old', SINCE - 5), { ...tag('c2', SINCE + 6), comment: [] }] : []),
      replies: async () => [tag('r1', SINCE + 7)],
    });
    expect(await result).toBe(true);
    expect(got.map((n) => n.id)).toEqual(['clickup_assigned:a1', 'clickup_mention:c1', 'clickup_mention:r1']);
    expect(got[2].openUrl).toContain('comment=c1'); // a reply links to its thread
    expect(finished).toEqual(['t1', 't2']);
  });

  test('a restart skips tasks already read', async () => {
    const asked: string[] = [];
    const { result, finished } = run({ comments: async (id) => (asked.push(id), []) }, new Set(['t1']));
    await result;
    expect(asked).toEqual(['t2']);
    expect(finished).toEqual(['t2']);
  });

  test('older comments are paged until they fall outside the window', async () => {
    const pages: (string | undefined)[] = [];
    const full = (start: number) => Array.from({ length: 25 }, (_, i) => tag(`c${start - i}`, start - i));
    const { result, got } = run({
      tasks: async (_t, _s, _p, assignee) => ({ tasks: assignee ? [] : [task('t1')], lastPage: true }),
      comments: async (_id, before) => (pages.push(before?.id), before === undefined ? full(SINCE + 30) : full(SINCE + 5)),
    });
    await result;
    expect(pages).toEqual([undefined, `c${SINCE + 6}`]); // second page ends before the window, so no third
    expect(got).toHaveLength(25 + 6);
  });

  test('a rate limit waits and retries; one unreadable task does not stop the rest', async () => {
    let calls = 0;
    const waits: number[] = [];
    const { result, finished } = run({
      comments: async (id) => {
        calls += 1;
        if (calls === 1) throw new ClickupApiError(429, 'rate');
        if (id === 't1') throw new ClickupApiError(404, 'gone');
        return [];
      },
      pause: async (ms) => void waits.push(ms),
    });
    expect(await result).toBe(true);
    expect(waits).toContain(60_000);
    expect(finished).toEqual(['t1', 't2']);
  });

  test('a rejected token ends the backfill', async () => {
    const { result } = run({ comments: async () => Promise.reject(new ClickupApiError(401, 'OAUTH_025')) });
    await expect(result).rejects.toThrow('401');
  });
});
