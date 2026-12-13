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
    const slackNew = note('slack:new', 'slack', 500);
    const assigned = note('clickup_assigned:a', 'clickup_assigned', 300);

    let saved: HighWaterMarks | null = null;
    const store = {
      getMarks: (): HighWaterMarks => ({ slack: 100, clickup_mention: null, clickup_assigned: 300 }),
      setMarks: (m: HighWaterMarks) => {
        saved = m;
      },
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
    expect(saved).toEqual({ slack: 500, clickup_mention: null, clickup_assigned: 300 });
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
