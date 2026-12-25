import { describe, expect, test } from 'vitest';
import {
  buildInboxHeaders,
  fetchInboxMentions,
  isTaskDone,
  mapAssignedTask,
  mapInboxBundle,
} from '../src/main/clickup';
import type { ClickupInboxCreds } from '../src/shared/types';

const INBOX: ClickupInboxCreds = {
  host: 'frontdoor-prod-ap-southeast-2-2.clickup.com',
  workspaceId: '42',
  authorization: 'Bearer sess',
  csrf: 'csrf9',
  sessionId: 'sid7',
};

describe('mapAssignedTask', () => {
  test('shows a task name as typed — ClickUp sends quotes and ampersands HTML-escaped', () => {
    const task = {
      id: '86q',
      name: 'Add &quot;Open in...&quot; links for R&amp;D',
      url: 'https://app.clickup.com/t/86q',
      date_updated: '1700001000000',
    };
    expect(mapAssignedTask(task).title).toBe('Add "Open in..." links for R&D');
  });

  test('maps an assigned task to a clickup_assigned Notification', () => {
    const task = {
      id: '86abc',
      name: 'Ship invoice fix',
      url: 'https://app.clickup.com/t/86abc',
      date_updated: '1700001000000',
      status: { status: 'in progress' },
      creator: { username: 'nitish' },
    };
    expect(mapAssignedTask(task)).toMatchObject({
      id: 'clickup_assigned:86abc',
      source: 'clickup_assigned',
      title: 'Ship invoice fix',
      tsMs: 1700001000000,
      openUrl: 'https://app.clickup.com/t/86abc',
      author: 'nitish',
      reply: { kind: 'clickup', taskId: '86abc' },
    });
  });
});

describe('isTaskDone', () => {
  const base = { id: '1', name: 't', url: 'u', date_updated: '1' };
  test('done when a done-date is stamped', () => {
    expect(isTaskDone({ ...base, date_done: '1700000000000' })).toBe(true);
  });
  test('done when the status type is done or closed', () => {
    expect(isTaskDone({ ...base, status: { type: 'done' } })).toBe(true);
    expect(isTaskDone({ ...base, status: { type: 'closed' } })).toBe(true);
  });
  test('open otherwise (no done-date, custom status)', () => {
    expect(isTaskDone({ ...base, date_done: null, status: { type: 'custom', status: 'in progress' } })).toBe(false);
  });
});

describe('mapInboxBundle', () => {
  const root = 'clickup:task:42:86abc';
  const resourceByName = new Map([[root, { id: '86abc', name: 'Ship invoice fix', entityResourceName: root }]]);
  const userById = new Map([['94894882', { id: 94894882, username: 'friend' }]]);
  const bundle = {
    id: 'b_1',
    rootEntityResourceName: root,
    hasMention: true,
    previewNotification: {
      id: '2026-10-18T16:26:38.004Z#task_history:999',
      userId: '100',
      historyItem: { actorId: 'clickup:user::94894882', comment: { text: 'can you review @nitish' } },
    },
  };

  test('maps a mention bundle to a clickup_mention Notification', () => {
    expect(mapInboxBundle(bundle, resourceByName, userById)).toMatchObject({
      id: 'clickup_mention:b_1',
      source: 'clickup_mention',
      title: 'Ship invoice fix',
      preview: 'can you review @nitish',
      author: 'friend',
      tsMs: Date.parse('2026-10-18T16:26:38.004Z'),
      openUrl: 'https://app.clickup.com/t/86abc',
      reply: { kind: 'clickup', taskId: '86abc' },
    });
  });
});

describe('buildInboxHeaders', () => {
  test('uses the real header names ClickUp expects', () => {
    const headers = buildInboxHeaders(INBOX);
    expect(headers.Authorization).toBe('Bearer sess');
    expect(headers['X-CSRF']).toBe('csrf9');
    expect(headers.sessionId).toBe('sid7');
    expect(headers['X-Workspace-ID']).toBe('42');
  });
});

describe('fetchInboxMentions', () => {
  test('returns {reauth:true} when the inbox endpoint answers 401', async () => {
    const fake401 = async () => ({ status: 401, ok: false, json: async () => ({}) });
    const result = await fetchInboxMentions(INBOX, fake401 as unknown as typeof fetch);
    expect(result).toEqual({ reauth: true });
  });

  test('POSTs to the regional frontdoor url with mentioned:true and maps mention bundles', async () => {
    let seenUrl = '';
    let seenBody: unknown = null;
    const fake200 = async (url: string, init?: { body?: string }) => {
      seenUrl = url;
      seenBody = init?.body ? JSON.parse(init.body) : null;
      return {
        status: 200,
        ok: true,
        json: async () => ({
          resources: [{ id: '86abc', name: 'Ship invoice fix', entityResourceName: 'clickup:task:42:86abc' }],
          users: [{ id: 94894882, username: 'friend' }],
          notificationBundleGroups: [
            {
              notificationBundles: [
                {
                  id: 'b_1',
                  rootEntityResourceName: 'clickup:task:42:86abc',
                  hasMention: true,
                  previewNotification: { id: '2026-10-18T16:26:38.004Z#x', historyItem: { actorId: 'clickup:user::94894882' } },
                },
                // An assignment-only bundle must be filtered out.
                { id: 'b_2', rootEntityResourceName: 'clickup:task:42:zzz', hasMention: false, previewNotification: { id: '2026-10-18T16:00:00.000Z#y' } },
              ],
            },
          ],
        }),
      };
    };
    const result = await fetchInboxMentions(INBOX, fake200 as unknown as typeof fetch);
    expect(seenUrl).toBe('https://frontdoor-prod-ap-southeast-2-2.clickup.com/inbox/v3/workspaces/42/notifications/bundles/search');
    expect((seenBody as { filteredBy: { mentioned: boolean } }).filteredBy.mentioned).toBe(true);
    expect('items' in result && result.items.map((n) => n.id)).toEqual(['clickup_mention:b_1']);
  });
});
