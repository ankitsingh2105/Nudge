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

const baselineStore = () => {
  let saved: HighWaterMarks | null = null;
  return {
    getMarks: (): HighWaterMarks => ({ slack: null, clickup_mention: null, clickup_assigned: null }),
    setMarks: (m: HighWaterMarks) => {
      saved = m;
    },
    getSeenAssigned: (): string[] | null => null,
    setSeenAssigned: () => {},
    get saved() {
      return saved;
    },
  };
};

describe('independent re-auth', () => {
  test('slack auth failure flags slack only and keeps inbox + assigned items', async () => {
    const mention = note('clickup_mention:m', 'clickup_mention', Date.now() - 2_000);
    const assigned = note('clickup_assigned:a', 'clickup_assigned', Date.now() - 3_000);
    const result = await pollOnce(
      {
        slack: async () => ({ reauth: true }),
        assigned: async () => [assigned],
        inbox: async () => ({ items: [mention] }),
      },
      baselineStore(),
    );
    expect(result.reauth).toEqual({ slack: true, inbox: false });
    expect(result.all.map((n) => n.id).sort()).toEqual(['clickup_assigned:a', 'clickup_mention:m']);
  });

  test('inbox re-auth flags inbox only and keeps slack + assigned items', async () => {
    const slack = note('slack:s', 'slack', Date.now() - 1_000);
    const assigned = note('clickup_assigned:a', 'clickup_assigned', Date.now() - 3_000);
    const result = await pollOnce(
      {
        slack: async () => [slack],
        assigned: async () => [assigned],
        inbox: async () => ({ reauth: true }),
      },
      baselineStore(),
    );
    expect(result.reauth).toEqual({ slack: false, inbox: true });
    expect(result.all.map((n) => n.id).sort()).toEqual(['clickup_assigned:a', 'slack:s']);
  });
});
