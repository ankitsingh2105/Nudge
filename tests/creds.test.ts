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

  test('populates the inbox block when all four session fields are present', () => {
    const result = validateCredentials({
      slackToken: 'xoxp-1',
      clickupToken: 'pk_1',
      clickupInbox: {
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

  test('trims surrounding whitespace and treats a blank token as missing', () => {
    const result = validateCredentials({ slackToken: '  xoxp-1  ', clickupToken: '   ' });
    expect(result).toEqual({ ok: false, missing: ['clickupToken'] });
  });
});

import { validateInboxComplete } from '../src/shared/creds-core';

describe('validateInboxComplete (fix 2: inbox-only re-auth)', () => {
  test('accepts a fully-filled inbox block', () => {
    expect(
      validateInboxComplete({ workspaceId: '42', authorization: 'Bearer x', csrf: 'c', sessionId: 's' }),
    ).toEqual({ ok: true, value: { workspaceId: '42', authorization: 'Bearer x', csrf: 'c', sessionId: 's' } });
  });
  test('lists the empty inbox fields when incomplete', () => {
    const r = validateInboxComplete({ workspaceId: '42', authorization: '', csrf: 'c', sessionId: '' });
    expect(r).toEqual({ ok: false, missing: ['authorization', 'sessionId'] });
  });
});
