import { describe, expect, test } from 'vitest';
import { commentMentionsUser, mapCommentMention, MentionScanner } from '../src/main/clickup-mentions';
import type { ClickupComment, MentionApi, TaskRef } from '../src/main/clickup-mentions';

const ME = '100';
const WEEK = 7 * 86_400_000;
const NOW = 1_800_000_000_000;
const TEAMS = [{ id: 't1', name: 'Workspace' }];

const tag = (userId: string) => ({ type: 'tag', text: '@someone', user: { id: Number(userId) } });
function comment(id: string, opts: Partial<ClickupComment> & { parts?: ClickupComment['comment'] } = {}): ClickupComment {
  return {
    id,
    comment: opts.parts ?? [{ text: 'hello' }],
    comment_text: opts.comment_text ?? 'hello',
    user: opts.user ?? { id: 200, username: 'priya' },
    assignee: opts.assignee ?? null,
    date: opts.date ?? String(NOW - 1_000),
    reply_count: opts.reply_count ?? 0,
  };
}
const task = (id: string, dateUpdated: number): TaskRef => ({ id, name: `Task ${id}`, url: `https://app.clickup.com/t/${id}`, dateUpdated });

describe('commentMentionsUser', () => {
  test('true when a tag part names the user', () => {
    expect(commentMentionsUser(comment('1', { parts: [{ text: 'hey ' }, tag(ME)] }), ME)).toBe(true);
  });
  test('false when the tag names someone else, or there is no tag', () => {
    expect(commentMentionsUser(comment('1', { parts: [tag('999')] }), ME)).toBe(false);
    expect(commentMentionsUser(comment('1'), ME)).toBe(false);
  });
  test('true for a comment assigned to the user', () => {
    expect(commentMentionsUser(comment('1', { assignee: { id: 100 } }), ME)).toBe(true);
  });
  test("false for the user's own comment, even if it tags them", () => {
    expect(commentMentionsUser(comment('1', { parts: [tag(ME)], user: { id: 100, username: 'me' } }), ME)).toBe(false);
  });
});

describe('mapCommentMention', () => {
  test('maps to a mention that opens the comment and replies on the task', () => {
    const n = mapCommentMention(comment('c9', { comment_text: ' can you check? ', date: '1799999990000' }), task('abc', 1));
    expect(n).toMatchObject({
      id: 'clickup_mention:c9',
      source: 'clickup_mention',
      title: 'Task abc',
      preview: 'can you check?',
      author: 'priya',
      tsMs: 1799999990000,
      openUrl: 'https://app.clickup.com/t/abc?comment=c9',
      reply: { kind: 'clickup', taskId: 'abc' },
    });
  });
  test('a threaded reply links to its parent comment', () => {
    expect(mapCommentMention(comment('r1'), task('abc', 1), 'c9').openUrl).toBe('https://app.clickup.com/t/abc?comment=c9');
  });
});

/** A fake API that records every call, so the request budget can be asserted. */
function fakeApi(tasks: TaskRef[], comments: Record<string, ClickupComment[]>, replies: Record<string, ClickupComment[]> = {}) {
  const calls: string[] = [];
  const api: MentionApi = {
    updatedTasks: async (_team, since) => {
      calls.push(`list>${since}`);
      return tasks.filter((t) => t.dateUpdated > since);
    },
    comments: async (taskId) => {
      calls.push(`comments:${taskId}`);
      return comments[taskId] ?? [];
    },
    replies: async (commentId) => {
      calls.push(`replies:${commentId}`);
      return replies[commentId] ?? [];
    },
  };
  return { api, calls };
}

describe('MentionScanner', () => {
  test('finds a mention on a recently updated task', async () => {
    const { api } = fakeApi([task('a', NOW - 5_000)], { a: [comment('c1', { parts: [tag(ME)] }), comment('c2')] });
    const found = await new MentionScanner().scan(api, ME, TEAMS, NOW, WEEK);
    expect(found.map((n) => n.id)).toEqual(['clickup_mention:c1']);
  });

  test('ignores a mention older than the window', async () => {
    const old = comment('c1', { parts: [tag(ME)], date: String(NOW - WEEK - 1_000) });
    const { api } = fakeApi([task('a', NOW - 5_000)], { a: [old] });
    expect(await new MentionScanner().scan(api, ME, TEAMS, NOW, WEEK)).toEqual([]);
  });

  test('does not re-read a task until it changes again, then picks up the new comment', async () => {
    const tasks = [task('a', NOW - 5_000)];
    const comments: Record<string, ClickupComment[]> = { a: [comment('c1')] };
    const { api, calls } = fakeApi(tasks, comments);
    const scanner = new MentionScanner();

    await scanner.scan(api, ME, TEAMS, NOW, WEEK);
    await scanner.scan(api, ME, TEAMS, NOW + 30_000, WEEK);
    expect(calls.filter((c) => c === 'comments:a')).toHaveLength(1);

    tasks[0] = task('a', NOW + 40_000);
    comments.a = [comment('c2', { parts: [tag(ME)], date: String(NOW + 40_000) }), comment('c1')];
    const found = await scanner.scan(api, ME, TEAMS, NOW + 60_000, WEEK);
    expect(calls.filter((c) => c === 'comments:a')).toHaveLength(2);
    expect(found.map((n) => n.id)).toEqual(['clickup_mention:c2']);
  });

  test('works to a request budget, newest task first, and carries the rest over', async () => {
    const tasks = [task('old', NOW - 9_000), task('new', NOW - 1_000), task('mid', NOW - 5_000)];
    const { api, calls } = fakeApi(tasks, {
      old: [comment('c-old', { parts: [tag(ME)] })],
      new: [comment('c-new', { parts: [tag(ME)] })],
      mid: [],
    });
    const scanner = new MentionScanner();

    const first = await scanner.scan(api, ME, TEAMS, NOW, WEEK, 2);
    expect(calls.filter((c) => c.startsWith('comments:'))).toEqual(['comments:new', 'comments:mid']);
    expect(first.map((n) => n.id)).toEqual(['clickup_mention:c-new']);
    expect(scanner.pending).toBe(1);

    const second = await scanner.scan(api, ME, TEAMS, NOW + 30_000, WEEK, 2);
    expect(second.map((n) => n.id).sort()).toEqual(['clickup_mention:c-new', 'clickup_mention:c-old']);
    expect(scanner.pending).toBe(0);
  });

  test('reads a thread when it has replies, and finds a mention inside it', async () => {
    const parent = comment('c1', { reply_count: 2 });
    const { api, calls } = fakeApi([task('a', NOW - 5_000)], { a: [parent] }, { c1: [comment('r1', { parts: [tag(ME)] })] });
    const found = await new MentionScanner().scan(api, ME, TEAMS, NOW, WEEK);
    expect(calls).toContain('replies:c1');
    expect(found[0]).toMatchObject({ id: 'clickup_mention:r1', openUrl: 'https://app.clickup.com/t/a?comment=c1' });
  });

  test('on first sight, an OLD thread is not opened — but it is once it grows', async () => {
    const tasks = [task('a', NOW - 5_000)];
    const comments: Record<string, ClickupComment[]> = {
      a: [comment('c1', { reply_count: 3, date: String(NOW - WEEK - 5_000) })],
    };
    const replies: Record<string, ClickupComment[]> = { c1: [] };
    const { api, calls } = fakeApi(tasks, comments, replies);
    const scanner = new MentionScanner();

    await scanner.scan(api, ME, TEAMS, NOW, WEEK);
    expect(calls).not.toContain('replies:c1');

    tasks[0] = task('a', NOW + 40_000);
    comments.a = [comment('c1', { reply_count: 4, date: String(NOW - WEEK - 5_000) })];
    replies.c1 = [comment('r9', { parts: [tag(ME)], date: String(NOW + 40_000) })];
    const found = await scanner.scan(api, ME, TEAMS, NOW + 60_000, WEEK);
    expect(calls).toContain('replies:c1');
    expect(found.map((n) => n.id)).toEqual(['clickup_mention:r9']);
  });

  test('an API failure leaves the queue intact for the next scan', async () => {
    const { api } = fakeApi([task('a', NOW - 5_000)], { a: [comment('c1', { parts: [tag(ME)] })] });
    const scanner = new MentionScanner();
    let fail = true;
    const flaky: MentionApi = {
      ...api,
      comments: async (id) => {
        if (fail) throw new Error('HTTP 429');
        return api.comments(id);
      },
    };
    await expect(scanner.scan(flaky, ME, TEAMS, NOW, WEEK)).rejects.toThrow('429');
    expect(scanner.pending).toBe(1);
    fail = false;
    expect((await scanner.scan(flaky, ME, TEAMS, NOW + 30_000, WEEK)).map((n) => n.id)).toEqual(['clickup_mention:c1']);
  });
});
