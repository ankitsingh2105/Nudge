import { describe, expect, test } from 'vitest';
import { pollOnce } from '../src/main/poller-core';
import type { HighWaterMarks, Notification } from '../src/shared/types';

function note(id: string, source: Notification['source'], tsMs: number): Notification {
  return {
    id,
    source,
    title: id,
    preview: '',
    author: 'x',
    tsMs,
    openUrl: '',
    reply: source === 'slack' ? { kind: 'slack', channel: 'C', threadTs: '1' } : { kind: 'clickup', taskId: 't' },
  };
}

describe('pollOnce', () => {
  test('merges sources, flags inbox reauth, and advances only the firing mark', async () => {
    // Timestamps are relative to now because pollOnce clamps to the recency window.
    const T = Date.now();
    const slackNew = note('slack:new', 'slack', T - 1_000);
    const assigned = note('clickup_assigned:a', 'clickup_assigned', T - 3_000);

    let saved: HighWaterMarks | null = null;
    const store = {
      getMarks: (): HighWaterMarks => ({ slack: T - 5_000, clickup_mention: null, clickup_assigned: T - 3_000 }),
      setMarks: (m: HighWaterMarks) => {
        saved = m;
      },
      getSeenAssigned: (): string[] | null => ['clickup_assigned:a'],
      setSeenAssigned: () => {},
    };

    const result = await pollOnce(
      {
        slack: async () => [slackNew],
        assigned: async () => [assigned],
        inbox: async () => ({ reauth: true }),
      },
      store,
    );

    expect(result.all.map((n) => n.id)).toEqual(['slack:new', 'clickup_assigned:a']);
    expect(result.fresh.map((n) => n.id)).toEqual(['slack:new']);
    expect(result.reauth.inbox).toBe(true);
    expect(result.reauth.slack).toBe(false);
    expect(result.unread).toBe(2);
    expect(saved).toEqual({ slack: T - 1_000, clickup_mention: null, clickup_assigned: T - 3_000 });
  });
});

import { shouldResolveIdentities } from '../src/main/poller-core';

describe('shouldResolveIdentities (fix 1: do not cache a failed resolve)', () => {
  test('skips re-resolving only when cached AND both identities are present', () => {
    expect(shouldResolveIdentities('fpA', 'fpA', true, true)).toBe(false);
  });
  test('re-resolves when a prior resolve failed even though the fingerprint matches', () => {
    expect(shouldResolveIdentities('fpA', 'fpA', false, true)).toBe(true);
    expect(shouldResolveIdentities('fpA', 'fpA', true, false)).toBe(true);
  });
  test('re-resolves when the credentials changed', () => {
    expect(shouldResolveIdentities('fpOld', 'fpNew', true, true)).toBe(true);
    expect(shouldResolveIdentities(null, 'fpA', false, false)).toBe(true);
  });
});

function memoryStore(marks: HighWaterMarks, seen: string[] | null) {
  const state = { marks, seen };
  return {
    state,
    getMarks: () => state.marks,
    setMarks: (m: HighWaterMarks) => {
      state.marks = m;
    },
    getSeenAssigned: () => state.seen,
    setSeenAssigned: (ids: string[]) => {
      state.seen = ids;
    },
  };
}
const NO_MARKS: HighWaterMarks = { slack: null, clickup_mention: null, clickup_assigned: null };

describe('first message after an empty baseline', () => {
  test('a source that answers with nothing still baselines, so its first real item is announced', async () => {
    const T = Date.now();
    const store = memoryStore({ ...NO_MARKS }, null);
    const empty = { slack: async () => [], assigned: async () => [], inbox: async () => ({ items: [] }) };

    const first = await pollOnce(empty, store, T);
    expect(first.fresh).toEqual([]);
    expect(store.state.marks.slack).toBe(T); // baselined to "now", not left null

    const dm = note('slack:dm', 'slack', T + 5_000);
    const second = await pollOnce({ ...empty, slack: async () => [dm] }, store, T + 10_000);
    expect(second.fresh.map((n) => n.id)).toEqual(['slack:dm']);
  });

  test('a source that FAILED does not baseline', async () => {
    const store = memoryStore({ ...NO_MARKS }, null);
    await pollOnce(
      {
        slack: async () => {
          throw new Error('offline');
        },
        assigned: async () => [],
        inbox: async () => ({ items: [] }),
      },
      store,
    );
    expect(store.state.marks.slack).toBeNull();
  });
});

describe('assigned tasks are fresh by id, not by timestamp', () => {
  const T = Date.now();
  const sources = (assigned: () => Promise<Notification[]>) => ({
    slack: async () => [],
    assigned,
    inbox: async () => ({ items: [] }),
  });

  test('first run baselines every task silently', async () => {
    const store = memoryStore({ ...NO_MARKS }, null);
    const result = await pollOnce(sources(async () => [note('clickup_assigned:a', 'clickup_assigned', T)]), store);
    expect(result.fresh).toEqual([]);
    expect(store.state.seen).toEqual(['clickup_assigned:a']);
  });

  test('an edit to a known task is NOT announced; a newly assigned task is', async () => {
    const store = memoryStore({ ...NO_MARKS }, ['clickup_assigned:a']);
    const result = await pollOnce(
      sources(async () => [
        note('clickup_assigned:a', 'clickup_assigned', T), // same task, just updated
        note('clickup_assigned:b', 'clickup_assigned', T - 400 * 86_400_000), // new to me, old task
      ]),
      store,
    );
    expect(result.fresh.map((n) => n.id)).toEqual(['clickup_assigned:b']);
    expect(result.all.map((n) => n.id).sort()).toEqual(['clickup_assigned:a', 'clickup_assigned:b']);
  });

  test('a failed fetch neither forgets known tasks nor reports ok', async () => {
    const store = memoryStore({ ...NO_MARKS }, ['clickup_assigned:a']);
    const result = await pollOnce(
      sources(async () => {
        throw new Error('HTTP 500');
      }),
      store,
    );
    expect(result.ok.assigned).toBe(false);
    expect(store.state.seen).toEqual(['clickup_assigned:a']);
  });
});

describe('mentions source', () => {
  test('comment-scan mentions join the feed and are announced past the mark', async () => {
    const T = Date.now();
    const store = memoryStore({ ...NO_MARKS, clickup_mention: T - 60_000 }, []);
    const result = await pollOnce(
      {
        slack: async () => [],
        assigned: async () => [],
        inbox: async () => ({ items: [] }),
        mentions: async () => [
          note('clickup_mention:new', 'clickup_mention', T - 1_000),
          note('clickup_mention:old', 'clickup_mention', T - 3 * 86_400_000),
        ],
      },
      store,
    );
    expect(result.all.map((n) => n.id)).toEqual(['clickup_mention:new', 'clickup_mention:old']);
    expect(result.fresh.map((n) => n.id)).toEqual(['clickup_mention:new']);
  });
});
