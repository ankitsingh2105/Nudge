import { describe, expect, test } from 'vitest';
import {
  buildInboxHeaders,
  fetchInboxMentions,
  mapAssignedTask,
  mapInboxItem,
} from '../src/main/clickup';
import type { ClickupInboxCreds } from '../src/shared/types';

const INBOX: ClickupInboxCreds = {
  workspaceId: '42',
  authorization: 'Bearer sess',
  csrf: 'csrf9',
  sessionId: 'sid7',
};

describe('mapAssignedTask', () => {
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

describe('mapInboxItem', () => {
  test('maps a private-inbox row to a clickup_mention Notification', () => {
    const item = {
      id: 'n_1',
      task_id: '86abc',
      text: 'can you review @nitish',
      date: 1700002000000,
      author: { username: 'friend' },
      task_url: 'https://app.clickup.com/t/86abc',
    };
    expect(mapInboxItem(item)).toMatchObject({
      id: 'clickup_mention:n_1',
      source: 'clickup_mention',
      tsMs: 1700002000000,
      openUrl: 'https://app.clickup.com/t/86abc',
      author: 'friend',
      reply: { kind: 'clickup', taskId: '86abc' },
    });
  });
});

describe('buildInboxHeaders', () => {
  test('carries the authorization, csrf and session values through', () => {
    const headers = buildInboxHeaders(INBOX);
    expect(headers.Authorization).toBe('Bearer sess');
    const values = Object.values(headers);
    expect(values).toContain('csrf9');
    expect(values).toContain('sid7');
  });
});

describe('fetchInboxMentions', () => {
  test('returns {reauth:true} when the inbox endpoint answers 401', async () => {
    const fake401 = async () => ({ status: 401, ok: false, json: async () => ({}) });
    const result = await fetchInboxMentions(INBOX, fake401 as unknown as typeof fetch);
    expect(result).toEqual({ reauth: true });
  });

  test('maps the notifications array on success', async () => {
    const fake200 = async () => ({
      status: 200,
      ok: true,
      json: async () => ({
        notifications: [
          { id: 'n_1', task_id: '86abc', text: 'hi', date: 1700002000000, author: { username: 'friend' }, task_url: 'u' },
        ],
      }),
    });
    const result = await fetchInboxMentions(INBOX, fake200 as unknown as typeof fetch);
    expect('items' in result && result.items.map((n) => n.id)).toEqual(['clickup_mention:n_1']);
  });
});
