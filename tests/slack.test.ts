import { describe, expect, test } from 'vitest';
import {
  classifySlackError,
  isMutedSlackText,
  mapDmToNotification,
  mapMatchToNotification,
  mentionedUserIds,
  readableSlackText,
  slackWebUrl,
} from '../src/main/slack';

const SELF = 'U_ME';

const mention = {
  type: 'message',
  user: 'U_FRIEND',
  username: 'friend',
  ts: '1700000000.000100',
  thread_ts: '1699999999.000001',
  text: 'hey <@U_ME> can you check this',
  channel: { id: 'C_GEN', name: 'general', is_im: false },
  permalink: 'https://acme.slack.com/archives/C_GEN/p1700000000000100',
};

describe('mapMatchToNotification', () => {
  test('maps a mention match to a Notification with a slack reply target', () => {
    const n = mapMatchToNotification(mention, SELF);
    expect(n).not.toBeNull();
    expect(n).toMatchObject({
      id: 'slack:C_GEN:1700000000.000100',
      source: 'slack',
      author: 'friend',
      tsMs: 1700000000000,
      openUrl: mention.permalink,
      reply: { kind: 'slack', channel: 'C_GEN', threadTs: '1699999999.000001' },
    });
  });

  test('threadTs falls back to the message ts when not in a thread', () => {
    const { thread_ts: _omit, ...noThread } = mention;
    const n = mapMatchToNotification(noThread, SELF);
    expect(n?.reply).toEqual({ kind: 'slack', channel: 'C_GEN', threadTs: '1700000000.000100' });
  });

  test('drops a message the user authored themselves', () => {
    expect(mapMatchToNotification({ ...mention, user: SELF }, SELF)).toBeNull();
  });

  test('drops a bot message', () => {
    expect(mapMatchToNotification({ ...mention, user: undefined, bot_id: 'B1' }, SELF)).toBeNull();
  });

  test('drops a broadcast whose only mention is <!channel>', () => {
    expect(
      mapMatchToNotification({ ...mention, text: 'heads up <!channel> standup in 5' }, SELF),
    ).toBeNull();
  });
});

describe('mapDmToNotification', () => {
  test('maps a DM to a Notification with the IM channel as the reply target', () => {
    const n = mapDmToNotification(
      { user: 'U_FRIEND', ts: '1700000500.000200', text: 'yo' },
      'D_IM1',
      SELF,
      'friend',
    );
    expect(n).toMatchObject({
      id: 'slack:D_IM1:1700000500.000200',
      source: 'slack',
      author: 'friend',
      reply: { kind: 'slack', channel: 'D_IM1', threadTs: '1700000500.000200' },
    });
  });

  test('drops the user’s own DM message', () => {
    expect(
      mapDmToNotification({ user: SELF, ts: '1700000500.000200', text: 'me' }, 'D_IM1', SELF),
    ).toBeNull();
  });
});

describe('classifySlackError', () => {
  test('classifies ok, auth, rate_limit and other', () => {
    expect(classifySlackError({ ok: true })).toBe('ok');
    expect(classifySlackError({ ok: false, error: 'invalid_auth' })).toBe('auth');
    expect(classifySlackError({ ok: false, error: 'ratelimited' })).toBe('rate_limit');
    expect(classifySlackError({ ok: false, error: 'fatal_error' })).toBe('other');
  });
});

describe('readable Slack text', () => {
  test('user ids become names, channel and link markup becomes plain text', () => {
    const names = new Map([['U0A9FMHNEBY', 'Priya'], ['U0A6VJ829EG', 'Ravi']]);
    expect(readableSlackText('<@U0A9FMHNEBY> <@U0A6VJ829EG> <@UNKNOWN1> schedule your 1 on 1s', names)).toBe(
      '@Priya @Ravi @UNKNOWN1 schedule your 1 on 1s',
    );
    expect(readableSlackText('see <#C123|tech-internal> and <https://x.io|the doc> <!here>', names)).toBe(
      'see #tech-internal and the doc @here',
    );
    expect(mentionedUserIds('<@U1> hi <@U2|bob> <@U1>')).toEqual(['U1', 'U2']);
  });

  test('attendance reminders are never shown', () => {
    const text = '# optional custom message\nReminder - <@USELF> Attendance pending for today, mark your attendance ASAP.';
    expect(isMutedSlackText(text)).toBe(true);
    expect(isMutedSlackText('<@USELF> schedule your 1 on 1s for monday')).toBe(false);
    const match = { ts: '1.0', text, user: 'UBOT', channel: { id: 'C1', name: 'daily-attendance' } };
    expect(mapMatchToNotification(match as never, 'USELF')).toBeNull();
  });
});

test('open links go straight to Slack in the browser, on the message thread', () => {
  expect(slackWebUrl('T07S77K1HMM', 'C0BQKV1GNA2', '1798110319.078849')).toBe(
    'https://app.slack.com/client/T07S77K1HMM/C0BQKV1GNA2/thread/C0BQKV1GNA2-1798110319.078849',
  );
});
