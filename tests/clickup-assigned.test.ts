import { describe, expect, test } from 'vitest';
import { ASSIGNED_SWEEP_GAP_MS, AssignedReader, isLiveOnProd, isTaskHidden } from '../src/main/clickup';
import type { AssignedPage, ClickupTask } from '../src/main/clickup';

const TEAM = [{ id: 't1', name: 'Tech' }];

function task(id: string, status: string, type = 'custom', done = false): ClickupTask {
  return {
    id,
    name: `task ${id}`,
    url: `https://app.clickup.com/t/${id}`,
    date_updated: '1700000000000',
    date_done: done ? '1700000000000' : null,
    status: { status, type },
  };
}

/** A fake list: `pages[n]` is page n; records which pages were asked for. */
function fakeList(pages: ClickupTask[][]) {
  const asked: number[] = [];
  const fetchPage = async (_team: string, page: number): Promise<AssignedPage> => {
    asked.push(page);
    return { tasks: pages[page] ?? [], lastPage: page >= pages.length - 1 };
  };
  return { asked, fetchPage };
}

describe('isLiveOnProd', () => {
  test('matches the status by name, however it is cased or spaced', () => {
    expect(isLiveOnProd(task('a', 'live on prod'))).toBe(true);
    expect(isLiveOnProd(task('a', 'Live On Prod'))).toBe(true);
    expect(isLiveOnProd(task('a', 'LIVE_ON_PROD'))).toBe(true);
    expect(isLiveOnProd(task('a', 'live on production'))).toBe(true);
  });

  test('the earlier stages are not shipped', () => {
    expect(isLiveOnProd(task('a', 'live on stage'))).toBe(false);
    expect(isLiveOnProd(task('a', 'live on dev'))).toBe(false);
    expect(isLiveOnProd(task('a', 'prod ready'))).toBe(false);
  });

  test('a list that set "live on prod" up as an ordinary status is still hidden', () => {
    expect(isTaskHidden(task('a', 'live on prod', 'custom', false))).toBe(true);
    expect(isTaskHidden(task('a', 'live on stage', 'custom', false))).toBe(false);
  });
});

describe('AssignedReader', () => {
  test('reads every page — open tasks behind pages of shipped work are found', async () => {
    const shipped = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => task(`s${from + i}`, 'live on prod', 'done', true));
    const list = fakeList([
      [task('a', 'to do', 'open'), ...shipped(99, 0)],
      shipped(100, 100),
      [task('b', 'developing'), task('c', 'live on stage')],
    ]);
    const items = await new AssignedReader().read(list.fetchPage, TEAM, 1_000);
    expect(items.map((n) => n.id).sort()).toEqual(['clickup_assigned:a', 'clickup_assigned:b', 'clickup_assigned:c']);
    expect(list.asked).toEqual([0, 1, 2]);
  });

  test('between sweeps only the first page is read, and deep tasks stay listed', async () => {
    const list = fakeList([[task('a', 'to do', 'open')], [task('b', 'developing')]]);
    const reader = new AssignedReader();
    await reader.read(list.fetchPage, TEAM, 1_000);
    list.asked.length = 0;
    const items = await reader.read(list.fetchPage, TEAM, 1_000 + 20_000);
    expect(list.asked).toEqual([0]);
    expect(items.map((n) => n.id).sort()).toEqual(['clickup_assigned:a', 'clickup_assigned:b']);
  });

  test('a deep task that ships moves to page one as done and drops out at once', async () => {
    const pages = [[task('a', 'to do', 'open')], [task('b', 'developing')]];
    const list = fakeList(pages);
    const reader = new AssignedReader();
    await reader.read(list.fetchPage, TEAM, 1_000);
    pages[0] = [task('b', 'live on prod', 'done', true), task('a', 'to do', 'open')];
    pages[1] = [];
    const items = await reader.read(list.fetchPage, TEAM, 1_000 + 20_000);
    expect(items.map((n) => n.id)).toEqual(['clickup_assigned:a']);
  });

  test('every page is read again once the sweep gap has passed, or when forced', async () => {
    const list = fakeList([[task('a', 'to do', 'open')], [task('b', 'developing')]]);
    const reader = new AssignedReader();
    await reader.read(list.fetchPage, TEAM, 1_000);
    list.asked.length = 0;
    await reader.read(list.fetchPage, TEAM, 1_000 + ASSIGNED_SWEEP_GAP_MS);
    expect(list.asked).toEqual([0, 1]);
    list.asked.length = 0;
    await reader.read(list.fetchPage, TEAM, 1_000 + ASSIGNED_SWEEP_GAP_MS + 1, true);
    expect(list.asked).toEqual([0, 1]);
  });

  test('a sweep that fails part-way keeps the last good list and is retried', async () => {
    const list = fakeList([[task('a', 'to do', 'open')], [task('b', 'developing')]]);
    const reader = new AssignedReader();
    await reader.read(list.fetchPage, TEAM, 1_000);
    const failing = async (_team: string, page: number): Promise<AssignedPage> => {
      if (page === 1) throw new Error('clickup HTTP 429');
      return { tasks: [task('a', 'to do', 'open')], lastPage: false };
    };
    await expect(reader.read(failing, TEAM, 1_000 + ASSIGNED_SWEEP_GAP_MS)).rejects.toThrow('429');
    list.asked.length = 0;
    const items = await reader.read(list.fetchPage, TEAM, 1_000 + ASSIGNED_SWEEP_GAP_MS + 20_000);
    expect(list.asked).toEqual([0, 1]);
    expect(items).toHaveLength(2);
  });

  test('tasks first found beyond page one are reported as backlog, not as news', async () => {
    const list = fakeList([[task('a', 'to do', 'open')], [task('b', 'developing')]]);
    const reader = new AssignedReader();
    await reader.read(list.fetchPage, TEAM, 1_000);
    expect(reader.backlogIds).toEqual(['b']);
  });
});
