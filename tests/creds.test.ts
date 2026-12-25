import { describe, expect, test } from 'vitest';
import { validateCredentials } from '../src/shared/creds-core';

describe('validateCredentials', () => {
  test('reports both required tokens missing on empty input', () => {
    const result = validateCredentials({});
    expect(result).toEqual({ ok: false, missing: ['slackToken', 'clickupToken'] });
  });

  test('accepts Slack + ClickUp tokens with no inbox block (mentions disabled)', () => {
    const result = validateCredentials({ slackToken: 'xoxp-1', clickupToken: 'pk_1' });
    expect(result).toEqual({
      ok: true,
      value: { slackToken: 'xoxp-1', clickupToken: 'pk_1', clickupInbox: null },
    });
  });

  test('populates the inbox block when all session fields are present', () => {
    const result = validateCredentials({
      slackToken: 'xoxp-1',
      clickupToken: 'pk_1',
      clickupInbox: {
        host: 'frontdoor-prod-x.clickup.com',
        workspaceId: '42',
        authorization: 'Bearer sess',
        csrf: 'csrf-tok',
        sessionId: 'sid-9',
      },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        slackToken: 'xoxp-1',
        clickupToken: 'pk_1',
        clickupInbox: {
          host: 'frontdoor-prod-x.clickup.com',
          workspaceId: '42',
          authorization: 'Bearer sess',
          csrf: 'csrf-tok',
          sessionId: 'sid-9',
        },
      },
    });
  });

  test('drops a partially-filled inbox block to null rather than half-configuring it', () => {
    const result = validateCredentials({
      slackToken: 'xoxp-1',
      clickupToken: 'pk_1',
      clickupInbox: { workspaceId: '42', authorization: '', csrf: '', sessionId: '' },
    });
    expect(result).toEqual({
      ok: true,
      value: { slackToken: 'xoxp-1', clickupToken: 'pk_1', clickupInbox: null },
    });
  });

  test('reports both missing only when BOTH tokens are blank', () => {
    expect(validateCredentials({ slackToken: '   ', clickupToken: '' })).toEqual({
      ok: false,
      missing: ['slackToken', 'clickupToken'],
    });
  });

  test('accepts just one token when the other is blank (trimmed)', () => {
    expect(validateCredentials({ slackToken: '  xoxp-1  ' })).toEqual({
      ok: true,
      value: { slackToken: 'xoxp-1', clickupToken: '', clickupInbox: null },
    });
    expect(validateCredentials({ clickupToken: 'pk_1' })).toEqual({
      ok: true,
      value: { slackToken: '', clickupToken: 'pk_1', clickupInbox: null },
    });
  });
});

import { validateInboxComplete } from '../src/shared/creds-core';

describe('validateInboxComplete (fix 2: inbox-only re-auth)', () => {
  test('accepts a fully-filled inbox block', () => {
    expect(
      validateInboxComplete({ host: 'fd.clickup.com', workspaceId: '42', authorization: 'Bearer x', csrf: 'c', sessionId: 's' }),
    ).toEqual({ ok: true, value: { host: 'fd.clickup.com', workspaceId: '42', authorization: 'Bearer x', csrf: 'c', sessionId: 's' } });
  });
  test('lists the empty inbox fields when incomplete', () => {
    const r = validateInboxComplete({ workspaceId: '42', authorization: '', csrf: 'c', sessionId: '' });
    expect(r).toEqual({ ok: false, missing: ['host', 'authorization', 'sessionId'] });
  });
});

import { mergeCredentials } from '../src/shared/creds-core';

describe('mergeCredentials (add one service without wiping the other)', () => {
  const existing = {
    slackToken: 's0',
    clickupToken: 'c0',
    clickupInbox: { host: 'fd.clickup.com', workspaceId: 'w', authorization: 'a', csrf: 'c', sessionId: 's' },
  };
  test('keeps existing tokens + inbox when the input leaves them blank', () => {
    expect(mergeCredentials({ slackToken: 'newS' }, existing)).toEqual({
      slackToken: 'newS',
      clickupToken: 'c0',
      clickupInbox: existing.clickupInbox,
    });
  });
  test('first-time save (no existing) just uses the input', () => {
    expect(mergeCredentials({ clickupToken: 'pk' }, null)).toEqual({
      slackToken: '',
      clickupToken: 'pk',
      clickupInbox: null,
    });
  });
});
