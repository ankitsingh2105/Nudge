import { describe, expect, test } from 'vitest';
import {
  ackMeeting,
  collectMeetingDue,
  emailFromFeedUrl,
  expandCalendar,
  findJoinUrl,
  fromGoogleEvents,
  fromMacCalendar,
  googleAuthUrl,
  googleEventUrl,
  isRinging,
  MEET_NAG_GAP_MS,
  MEET_NAG_SLOW_AFTER_MS,
  MEET_NAG_SLOW_GAP_MS,
  MEET_RING_AFTER_MS,
  isGooglePublicFeed,
  normalizeFeedUrl,
  parseGoogleClientFile,
  parseIcs,
} from '../src/shared/calendar-core';
import type { CalEvent, MeetingRing } from '../src/shared/types';

const utc = (iso: string) => Date.parse(iso);
const IST = { localTz: 'Asia/Kolkata' };

/** Wrap event bodies in a Google-style calendar. */
function ics(...events: string[]): string {
  return [
    'BEGIN:VCALENDAR',
    'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
    'VERSION:2.0',
    'X-WR-CALNAME:me@example.com',
    'X-WR-TIMEZONE:Asia/Kolkata',
    ...events.flatMap((e) => ['BEGIN:VEVENT', ...e.trim().split('\n').map((l) => l.trimStart()), 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n');
}

const starts = (text: string, from: string, to: string, opts = IST) =>
  expandCalendar(parseIcs(text), utc(from), utc(to), opts).events.map((e) => new Date(e.startMs).toISOString());

describe('parseIcs', () => {
  test('reads the calendar name and zone, and unfolds long lines', () => {
    // The continuation line keeps its single leading space, exactly as a feed sends it.
    const text = ics(`
        UID:a@google.com
        DTSTART:20261224T060000Z
        DTEND:20261224T063000Z
        SUMMARY:Planning\\, part 2
        DESCRIPTION:line one\\nline two is very long and Google folds it at seventy`).replace(
      'at seventy\r\n',
      'at seventy\r\n -five characters like this\r\n',
    );
    const cal = parseIcs(text);
    expect(cal.name).toBe('me@example.com');
    expect(cal.timezone).toBe('Asia/Kolkata');
    expect(cal.events).toHaveLength(1);
    expect(cal.events[0].summary).toBe('Planning, part 2');
    expect(cal.events[0].description).toBe('line one\nline two is very long and Google folds it at seventy-five characters like this');
  });

  test('a reminder inside an event does not overwrite the event’s own text', () => {
    const text = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:a@google.com',
      'DTSTART:20261224T060000Z',
      'SUMMARY:Standup',
      'DESCRIPTION:real description',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:This is an event reminder',
      'TRIGGER:-P0DT0H10M0S',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(parseIcs(text).events[0].description).toBe('real description');
  });

  test('a parameter value in quotes may contain a colon', () => {
    const cal = parseIcs(
      ics(`
        UID:a@google.com
        DTSTART:20261224T060000Z
        ATTENDEE;CN="Team: Tech";PARTSTAT=DECLINED:mailto:Me@Example.com`),
    );
    expect(cal.events[0].attendees).toEqual([{ email: 'me@example.com', partstat: 'DECLINED' }]);
  });
});

describe('expandCalendar — single events', () => {
  const one = ics(`
    UID:a@google.com
    DTSTART:20261224T060000Z
    DTEND:20261224T063000Z
    SUMMARY:Design review`);

  test('an event inside the window is returned with its times', () => {
    const { events } = expandCalendar(parseIcs(one), utc('2026-12-24T00:00:00Z'), utc('2026-12-25T00:00:00Z'), IST);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      title: 'Design review',
      startMs: utc('2026-12-24T06:00:00Z'),
      endMs: utc('2026-12-24T06:30:00Z'),
      allDay: false,
    });
  });

  test('an event outside the window is not', () => {
    expect(starts(one, '2026-12-25T00:00:00Z', '2026-12-26T00:00:00Z')).toEqual([]);
  });

  test('an event still running when the window opens is included', () => {
    expect(starts(one, '2026-12-24T06:15:00Z', '2026-12-25T00:00:00Z')).toEqual(['2026-12-24T06:00:00.000Z']);
  });

  test('a time written in a named zone is converted from that zone', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART;TZID=Asia/Kolkata:20261224T113000
      DTEND;TZID=Asia/Kolkata:20261224T120000`);
    expect(starts(text, '2026-12-24T00:00:00Z', '2026-12-25T00:00:00Z')).toEqual(['2026-12-24T06:00:00.000Z']);
  });

  test('a cancelled event is left out', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART:20261224T060000Z
      STATUS:CANCELLED`);
    expect(starts(text, '2026-12-24T00:00:00Z', '2026-12-25T00:00:00Z')).toEqual([]);
  });

  test('an event the calendar owner declined is left out; someone else declining is not', () => {
    const text = ics(
      `
      UID:a@google.com
      DTSTART:20261224T060000Z
      ATTENDEE;PARTSTAT=DECLINED:mailto:me@example.com`,
      `
      UID:b@google.com
      DTSTART:20261224T070000Z
      ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com
      ATTENDEE;PARTSTAT=DECLINED:mailto:other@example.com`,
    );
    const got = starts(text, '2026-12-24T00:00:00Z', '2026-12-25T00:00:00Z', { ...IST, selfEmail: 'me@example.com' } as never);
    expect(got).toEqual(['2026-12-24T07:00:00.000Z']);
  });

  test('an all-day event starts at local midnight and is flagged all-day', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART;VALUE=DATE:20261225
      DTEND;VALUE=DATE:20261226
      SUMMARY:Christmas`);
    const { events } = expandCalendar(parseIcs(text), utc('2026-12-24T18:30:00Z'), utc('2026-12-25T18:30:00Z'), IST);
    expect(events).toHaveLength(1);
    expect(events[0].allDay).toBe(true);
    // Midnight in India is 18:30 UTC the day before.
    expect(new Date(events[0].startMs).toISOString()).toBe('2026-12-24T18:30:00.000Z');
    expect(events[0].endMs - events[0].startMs).toBe(86_400_000);
  });
});

describe('expandCalendar — repeating events', () => {
  const standup = `
    UID:standup_R20261007T060000@google.com
    DTSTART;TZID=Asia/Kolkata:20261007T113000
    DTEND;TZID=Asia/Kolkata:20261007T120000
    RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA
    SUMMARY:Daily tech stand up`;

  test('a weekday meeting yields one occurrence per weekday in the window', () => {
    // Thu 24 Dec … Wed 30 Dec 2026: no Sunday the 27th.
    expect(starts(ics(standup), '2026-12-23T18:30:00Z', '2026-12-30T18:30:00Z')).toEqual([
      '2026-12-24T06:00:00.000Z',
      '2026-12-25T06:00:00.000Z',
      '2026-12-26T06:00:00.000Z',
      '2026-12-28T06:00:00.000Z',
      '2026-12-29T06:00:00.000Z',
      '2026-12-30T06:00:00.000Z',
    ]);
  });

  test('a deleted occurrence (EXDATE) is skipped', () => {
    const text = ics(`${standup}\n    EXDATE;TZID=Asia/Kolkata:20261225T113000`);
    expect(starts(text, '2026-12-23T18:30:00Z', '2026-12-26T18:30:00Z')).toEqual([
      '2026-12-24T06:00:00.000Z',
      '2026-12-26T06:00:00.000Z',
    ]);
  });

  test('a moved occurrence shows at its new time, not also at the old one', () => {
    const moved = `
      UID:standup_R20261007T060000@google.com
      RECURRENCE-ID;TZID=Asia/Kolkata:20261225T113000
      DTSTART;TZID=Asia/Kolkata:20261225T150000
      DTEND;TZID=Asia/Kolkata:20261225T153000
      SUMMARY:Daily tech stand up (moved)`;
    const { events } = expandCalendar(parseIcs(ics(standup, moved)), utc('2026-12-24T18:30:00Z'), utc('2026-12-25T18:30:00Z'), IST);
    expect(events.map((e) => [new Date(e.startMs).toISOString(), e.title])).toEqual([
      ['2026-12-25T09:30:00.000Z', 'Daily tech stand up (moved)'],
    ]);
  });

  test('a cancelled single occurrence disappears', () => {
    const cancelled = `
      UID:standup_R20261007T060000@google.com
      RECURRENCE-ID;TZID=Asia/Kolkata:20261225T113000
      DTSTART;TZID=Asia/Kolkata:20261225T113000
      STATUS:CANCELLED`;
    expect(starts(ics(standup, cancelled), '2026-12-24T18:30:00Z', '2026-12-25T18:30:00Z')).toEqual([]);
  });

  test('UNTIL ends the series', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART;TZID=Asia/Kolkata:20261221T100000
      RRULE:FREQ=DAILY;UNTIL=20261223T182959Z`);
    expect(starts(text, '2026-12-20T00:00:00Z', '2026-12-30T00:00:00Z')).toEqual([
      '2026-12-21T04:30:00.000Z',
      '2026-12-22T04:30:00.000Z',
      '2026-12-23T04:30:00.000Z',
    ]);
  });

  test('COUNT ends the series, counted from the first occurrence even when that is before the window', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART:20261201T090000Z
      RRULE:FREQ=WEEKLY;COUNT=4`);
    expect(starts(text, '2026-12-14T00:00:00Z', '2027-01-31T00:00:00Z')).toEqual([
      '2026-12-15T09:00:00.000Z',
      '2026-12-22T09:00:00.000Z',
    ]);
  });

  test('every second day', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART:20261220T090000Z
      RRULE:FREQ=DAILY;INTERVAL=2`);
    expect(starts(text, '2026-12-23T00:00:00Z', '2026-12-28T00:00:00Z')).toEqual([
      '2026-12-24T09:00:00.000Z',
      '2026-12-26T09:00:00.000Z',
    ]);
  });

  test('every second week keeps to its own weeks', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART:20261203T090000Z
      RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TH`);
    expect(starts(text, '2026-12-01T00:00:00Z', '2027-01-10T00:00:00Z')).toEqual([
      '2026-12-03T09:00:00.000Z',
      '2026-12-17T09:00:00.000Z',
      '2026-12-31T09:00:00.000Z',
    ]);
  });

  test('monthly on the 31st skips the months that have no 31st', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART:20261031T090000Z
      RRULE:FREQ=MONTHLY`);
    expect(starts(text, '2026-10-01T00:00:00Z', '2027-02-01T00:00:00Z')).toEqual([
      '2026-10-31T09:00:00.000Z',
      '2026-12-31T09:00:00.000Z',
      '2027-01-31T09:00:00.000Z',
    ]);
  });

  test('monthly on the second Tuesday, and on the last Friday', () => {
    const second = ics(`
      UID:a@google.com
      DTSTART:20261110T090000Z
      RRULE:FREQ=MONTHLY;BYDAY=2TU`);
    expect(starts(second, '2026-11-01T00:00:00Z', '2027-02-01T00:00:00Z')).toEqual([
      '2026-11-10T09:00:00.000Z',
      '2026-12-08T09:00:00.000Z',
      '2027-01-12T09:00:00.000Z',
    ]);
    const last = ics(`
      UID:b@google.com
      DTSTART:20261127T090000Z
      RRULE:FREQ=MONTHLY;BYDAY=-1FR`);
    expect(starts(last, '2026-11-01T00:00:00Z', '2027-02-01T00:00:00Z')).toEqual([
      '2026-11-27T09:00:00.000Z',
      '2026-12-25T09:00:00.000Z',
      '2027-01-29T09:00:00.000Z',
    ]);
  });

  test('a yearly all-day event (a birthday) lands on its date', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART;VALUE=DATE:20200105
      DTEND;VALUE=DATE:20200106
      RRULE:FREQ=YEARLY`);
    const { events } = expandCalendar(parseIcs(text), utc('2027-01-01T00:00:00Z'), utc('2027-01-10T00:00:00Z'), IST);
    expect(events.map((e) => new Date(e.startMs).toISOString())).toEqual(['2027-01-04T18:30:00.000Z']);
    expect(events[0].allDay).toBe(true);
  });

  test('a meeting keeps its local time across a daylight-saving change', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART;TZID=America/New_York:20260105T090000
      RRULE:FREQ=WEEKLY;BYDAY=MO`);
    // 09:00 in New York is 14:00 UTC in winter and 13:00 UTC in summer.
    expect(starts(text, '2026-01-05T00:00:00Z', '2026-01-06T00:00:00Z')).toEqual(['2026-01-05T14:00:00.000Z']);
    expect(starts(text, '2026-07-06T00:00:00Z', '2026-07-07T00:00:00Z')).toEqual(['2026-07-06T13:00:00.000Z']);
  });

  test('a rule this reader cannot follow is counted and shown once, at its first date', () => {
    const text = ics(`
      UID:a@google.com
      DTSTART:20261224T090000Z
      RRULE:FREQ=YEARLY;BYWEEKNO=20`);
    const got = expandCalendar(parseIcs(text), utc('2026-12-24T00:00:00Z'), utc('2028-01-01T00:00:00Z'), IST);
    expect(got.unsupportedRules).toBe(1);
    expect(got.events).toHaveLength(1);
  });

  test('occurrences come back soonest first across events', () => {
    const text = ics(
      `
      UID:late@google.com
      DTSTART:20261224T100000Z`,
      standup,
    );
    expect(starts(text, '2026-12-23T18:30:00Z', '2026-12-24T18:30:00Z')).toEqual([
      '2026-12-24T06:00:00.000Z',
      '2026-12-24T10:00:00.000Z',
    ]);
  });
});

describe('findJoinUrl', () => {
  const none = { conference: '', location: '', description: '', url: '' };

  test('uses Google’s own conference field', () => {
    expect(findJoinUrl({ ...none, conference: 'https://meet.google.com/ryy-mcim-qkv' })).toBe('https://meet.google.com/ryy-mcim-qkv');
  });

  test('finds the Meet link Google writes into the description', () => {
    const description =
      '-::~:~::~:~:~:~::-\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\n\nLearn more about Meet at: https://support.google.com/a/users/answer/9282720\n\nPlease do not edit this section.\n-::~:~::~:~::-';
    expect(findJoinUrl({ ...none, description })).toBe('https://meet.google.com/abc-defg-hij');
  });

  test('finds a Zoom link in the location, and a Teams link inside HTML', () => {
    expect(findJoinUrl({ ...none, location: 'https://acme.zoom.us/j/123456789?pwd=abc' })).toBe('https://acme.zoom.us/j/123456789?pwd=abc');
    const description = '<a href="https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=1">Join</a>';
    expect(findJoinUrl({ ...none, description })).toBe('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=1');
  });

  test('drops the full stop that ends a sentence', () => {
    expect(findJoinUrl({ ...none, description: 'Call is at https://meet.google.com/abc-defg-hij.' })).toBe('https://meet.google.com/abc-defg-hij');
  });

  test('an ordinary link is not a call', () => {
    expect(findJoinUrl({ ...none, description: 'Agenda: https://docs.google.com/document/d/1', location: 'Room 4' })).toBeNull();
  });
});

describe('googleEventUrl', () => {
  test('builds the same eid Google puts in its own links for an occurrence of a series', () => {
    // Checked against a real Google Calendar link: id "<base>_<utc start>" + space + address, base64 without padding.
    const url = googleEventUrl('abc123_R20261007T060000@google.com', 'me@example.com', { ms: utc('2026-12-24T06:00:00Z'), allDay: false });
    const eid = new URL(url as string).searchParams.get('eid') as string;
    expect(atob(eid)).toBe('abc123_20261224T060000Z me@example.com');
  });

  test('a one-off event uses its id as is', () => {
    const url = googleEventUrl('abc123@google.com', 'me@example.com', null);
    expect(atob(new URL(url as string).searchParams.get('eid') as string)).toBe('abc123 me@example.com');
  });

  test('no link without the owner’s address, or for an event that is not Google’s', () => {
    expect(googleEventUrl('abc123@google.com', null, null)).toBeNull();
    expect(googleEventUrl('040000008200E00074C5B7101A82E008', 'me@example.com', null)).toBeNull();
  });
});

describe('meeting alarm', () => {
  const LEAD = 60_000;
  const START = utc('2026-12-24T06:00:00Z');
  const meeting: CalEvent = {
    id: 'standup|1',
    title: 'Daily tech stand up',
    startMs: START,
    endMs: START + 30 * 60_000,
    allDay: false,
    joinUrl: 'https://meet.google.com/ryy-mcim-qkv',
    openUrl: null,
    location: '',
  };
  const none: Record<string, MeetingRing> = {};

  test('silent before the lead time, rings once it is reached', () => {
    expect(collectMeetingDue([meeting], none, START - LEAD - 1, LEAD).due).toEqual([]);
    const at = collectMeetingDue([meeting], none, START - LEAD, LEAD);
    expect(at.due).toEqual([meeting]);
    expect(at.rings[meeting.id]).toMatchObject({ nudges: 1, acked: false });
  });

  test('rings again only after the gap', () => {
    const first = collectMeetingDue([meeting], none, START - LEAD, LEAD);
    expect(collectMeetingDue([meeting], first.rings, START - LEAD + MEET_NAG_GAP_MS - 1, LEAD).due).toEqual([]);
    const second = collectMeetingDue([meeting], first.rings, START - LEAD + MEET_NAG_GAP_MS, LEAD);
    expect(second.due).toEqual([meeting]);
    expect(second.rings[meeting.id].nudges).toBe(2);
  });

  test('joining or dismissing stops it for good', () => {
    const first = collectMeetingDue([meeting], none, START - LEAD, LEAD);
    const acked = ackMeeting(first.rings, meeting);
    expect(collectMeetingDue([meeting], acked, START + 10_000, LEAD).due).toEqual([]);
    expect(isRinging(meeting, acked, START + 10_000, LEAD)).toBe(false);
  });

  test('a click before it has rung never silences it — it always rings at its time', () => {
    for (const early of [none, ackMeeting(none, meeting)]) {
      expect(early).toEqual(none);
      expect(collectMeetingDue([meeting], early, START - LEAD, LEAD).due).toEqual([meeting]);
    }
  });

  test('a missed alarm keeps ringing: every 30s at first, then every 2 minutes until the meeting ends', () => {
    let rings = none;
    const rang: number[] = [];
    for (let t = START - LEAD; t < START + 12 * 60_000; t += 1000) {
      const r = collectMeetingDue([meeting], rings, t, LEAD);
      rings = r.rings;
      if (r.due.length > 0) rang.push((t - START) / 1000);
    }
    expect(rang.slice(0, 4)).toEqual([-LEAD / 1000, -LEAD / 1000 + 30, -LEAD / 1000 + 60, -LEAD / 1000 + 90]);
    const late = rang.filter((s) => s >= MEET_NAG_SLOW_AFTER_MS / 1000 + 120);
    expect(late.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < late.length; i += 1) expect(late[i] - late[i - 1]).toBe(MEET_NAG_SLOW_GAP_MS / 1000);
  });

  test('gives up half an hour after the start', () => {
    expect(collectMeetingDue([meeting], none, START + MEET_RING_AFTER_MS - 1, LEAD).due).toEqual([meeting]);
    expect(collectMeetingDue([meeting], none, START + MEET_RING_AFTER_MS, LEAD).due).toEqual([]);
  });

  test('a meeting shorter than that stops ringing when it ends', () => {
    const short = { ...meeting, endMs: START + 2 * 60_000 };
    expect(collectMeetingDue([short], none, START + 2 * 60_000, LEAD).due).toEqual([]);
  });

  test('an all-day event never rings', () => {
    const allDay = { ...meeting, allDay: true };
    expect(collectMeetingDue([allDay], none, START, LEAD).due).toEqual([]);
  });

  test('the same meeting moved to a new time rings again (its id changes with its start)', () => {
    const acked = ackMeeting(collectMeetingDue([meeting], none, START - LEAD, LEAD).rings, meeting);
    const moved = { ...meeting, id: 'standup|2', startMs: START + 3_600_000, endMs: START + 5_400_000 };
    expect(collectMeetingDue([moved], acked, moved.startMs - LEAD, LEAD).due).toEqual([moved]);
  });

  test('ring state for meetings more than a day old is dropped', () => {
    const acked = ackMeeting(collectMeetingDue([meeting], none, START - LEAD, LEAD).rings, meeting);
    expect(collectMeetingDue([], acked, START + 86_400_000 + 1, LEAD).rings).toEqual({});
    expect(collectMeetingDue([], acked, START + 3_600_000, LEAD).rings[meeting.id].acked).toBe(true);
  });
});

describe('feed address', () => {
  test('the owner’s address is read from a Google feed URL', () => {
    expect(emailFromFeedUrl('https://calendar.google.com/calendar/ical/me%40example.com/private-0123abcd/basic.ics')).toBe('me@example.com');
    expect(emailFromFeedUrl('https://calendar.google.com/calendar/ical/c_abc%40group.calendar.google.com/private-x/basic.ics')).toBe(
      'c_abc@group.calendar.google.com',
    );
    expect(emailFromFeedUrl('https://example.com/feed.ics')).toBeNull();
  });

  test('tells Google’s public address from the secret one', () => {
    expect(isGooglePublicFeed('https://calendar.google.com/calendar/ical/me%40example.com/public/basic.ics')).toBe(true);
    expect(isGooglePublicFeed('https://calendar.google.com/calendar/ical/me%40example.com/private-0123abcd/basic.ics')).toBe(false);
    expect(isGooglePublicFeed('https://example.com/public/basic.ics')).toBe(false);
    expect(isGooglePublicFeed('not a url')).toBe(false);
  });

  test('accepts https and webcal, refuses anything else', () => {
    expect(normalizeFeedUrl('  https://calendar.google.com/calendar/ical/a/private-b/basic.ics ')).toBe(
      'https://calendar.google.com/calendar/ical/a/private-b/basic.ics',
    );
    expect(normalizeFeedUrl('webcal://example.com/feed.ics')).toBe('https://example.com/feed.ics');
    expect(normalizeFeedUrl('http://example.com/feed.ics')).toBeNull();
    expect(normalizeFeedUrl('http://localhost:8080/feed.ics')).toBe('http://localhost:8080/feed.ics');
    expect(normalizeFeedUrl('not a url')).toBeNull();
  });
});

describe('fromMacCalendar — what the Mac calendar reader prints', () => {
  const base = {
    uid: 'abc123@google.com',
    title: 'Daily stand up',
    startMs: utc('2026-12-24T06:00:00Z'),
    endMs: utc('2026-12-24T06:30:00Z'),
    allDay: false,
    location: '',
    notes: '',
    url: '',
    account: 'Work',
    accountKind: 'caldav',
    cancelled: false,
    declined: false,
    selfEmail: 'me@example.com',
    occurrenceMs: null,
  };
  const read = (...events: object[]) => fromMacCalendar({ access: 'granted', accounts: [{ title: 'Work', kind: 'caldav' }], events });

  test('passes the permission state through and lists accounts', () => {
    expect(fromMacCalendar({ access: 'denied' })).toEqual({ access: 'denied', accounts: [], events: [] });
    expect(read().accounts).toEqual([{ title: 'Work', kind: 'caldav' }]);
    expect(fromMacCalendar('garbage')).toEqual({ access: 'unknown', accounts: [], events: [] });
  });

  test('finds the Meet link Google writes into the notes', () => {
    const notes = '-::~:~::~:~:~:~::~:~::-\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\nLearn more about Meet at: https://support.google.com/a/users/answer/9282720\n';
    const [ev] = read({ ...base, notes }).events;
    expect(ev.joinUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect(ev.id).toBe(`abc123@google.com|${base.startMs}`);
    expect(ev.title).toBe('Daily stand up');
  });

  test('builds the Google Calendar page for a Google event, with the occurrence for a repeating one', () => {
    const [single] = read(base).events;
    expect(single.openUrl).toBe(googleEventUrl(base.uid, 'me@example.com', null));
    const [repeat] = read({ ...base, occurrenceMs: base.startMs }).events;
    expect(repeat.openUrl).toBe(googleEventUrl(base.uid, 'me@example.com', { ms: base.startMs, allDay: false }));
  });

  test('falls back to the account name for the email, and gives no page for a non-Google event', () => {
    const [ev] = read({ ...base, selfEmail: '', account: 'me@example.com' }).events;
    expect(ev.openUrl).toBe(googleEventUrl(base.uid, 'me@example.com', null));
    expect(read({ ...base, selfEmail: '', account: 'Work' }).events[0].openUrl).toBeNull();
    expect(read({ ...base, uid: 'XYZ-LOCAL' }).events[0].openUrl).toBeNull();
  });

  test('drops cancelled and declined events, duplicates, and rows with no usable time', () => {
    const out = read(
      base,
      { ...base },
      { ...base, uid: 'c@google.com', cancelled: true },
      { ...base, uid: 'd@google.com', declined: true },
      { ...base, uid: 'e@google.com', startMs: 'soon' },
    );
    expect(out.events).toHaveLength(1);
  });

  test('sorts by start and names an untitled event', () => {
    const later = { ...base, uid: 'z@google.com', title: '', startMs: base.startMs + 3_600_000, endMs: base.endMs + 3_600_000 };
    const out = read(later, base).events;
    expect(out.map((e) => e.title)).toEqual(['Daily stand up', '(no title)']);
  });
});

describe('fromGoogleEvents — what the Google Calendar API returns', () => {
  const timed = {
    id: 'abc_20261224T060000Z',
    status: 'confirmed',
    summary: 'Daily stand up',
    htmlLink: 'https://www.google.com/calendar/event?eid=abc',
    hangoutLink: 'https://meet.google.com/abc-defg-hij',
    start: { dateTime: '2026-12-24T11:30:00+05:30' },
    end: { dateTime: '2026-12-24T12:00:00+05:30' },
  };

  test('reads a timed meeting with its Meet link and its calendar page', () => {
    expect(fromGoogleEvents([timed])).toEqual([
      {
        id: `abc_20261224T060000Z|${utc('2026-12-24T06:00:00Z')}`,
        title: 'Daily stand up',
        startMs: utc('2026-12-24T06:00:00Z'),
        endMs: utc('2026-12-24T06:30:00Z'),
        allDay: false,
        joinUrl: 'https://meet.google.com/abc-defg-hij',
        openUrl: 'https://www.google.com/calendar/event?eid=abc',
        location: '',
      },
    ]);
  });

  test('takes the video entry point, then a link in the location or description', () => {
    const viaEntry = { ...timed, hangoutLink: undefined, conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1' }, { entryPointType: 'video', uri: 'https://zoom.us/j/123' }] } };
    const viaText = { ...timed, hangoutLink: undefined, description: 'join at https://teams.microsoft.com/l/meetup-join/xyz.' };
    expect(fromGoogleEvents([viaEntry])[0].joinUrl).toBe('https://zoom.us/j/123');
    expect(fromGoogleEvents([viaText])[0].joinUrl).toBe('https://teams.microsoft.com/l/meetup-join/xyz');
    expect(fromGoogleEvents([{ ...timed, hangoutLink: undefined }])[0].joinUrl).toBeNull();
  });

  test('an all-day event runs from local midnight to local midnight', () => {
    const [ev] = fromGoogleEvents([{ id: 'd1', summary: 'Offsite', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } }]);
    expect(ev.allDay).toBe(true);
    expect(ev.startMs).toBe(new Date(2026, 11, 25).getTime());
    expect(ev.endMs).toBe(new Date(2026, 11, 26).getTime());
  });

  test('drops cancelled events, ones I declined, working-location markers and junk', () => {
    const out = fromGoogleEvents([
      { ...timed, id: 'c', status: 'cancelled' },
      { ...timed, id: 'd', attendees: [{ email: 'x@example.com', responseStatus: 'accepted' }, { self: true, responseStatus: 'declined' }] },
      { ...timed, id: 'w', eventType: 'workingLocation' },
      { id: 'j', summary: 'no times' },
      'garbage',
      { ...timed, id: 'ok', attendees: [{ self: true, responseStatus: 'needsAction' }] },
    ]);
    expect(out.map((e) => e.id.split('|')[0])).toEqual(['ok']);
    expect(fromGoogleEvents(null)).toEqual([]);
  });

  test('names an untitled event and sorts by start', () => {
    const later = { ...timed, id: 'z', summary: undefined, start: { dateTime: '2026-12-24T13:00:00+05:30' }, end: { dateTime: '2026-12-24T13:30:00+05:30' } };
    expect(fromGoogleEvents([later, timed]).map((e) => e.title)).toEqual(['Daily stand up', '(no title)']);
  });
});

describe('googleAuthUrl', () => {
  test('asks for read-only events, offline, with the PKCE challenge and state', () => {
    const u = new URL(googleAuthUrl('https://accounts.google.com/o/oauth2/v2/auth', { clientId: '1-a.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:5123', challenge: 'CH', state: 'ST' }));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: '1-a.apps.googleusercontent.com',
      redirect_uri: 'http://127.0.0.1:5123',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
      code_challenge: 'CH',
      code_challenge_method: 'S256',
      state: 'ST',
      access_type: 'offline',
      prompt: 'consent',
    });
  });
});

describe('parseGoogleClientFile — the JSON Google offers to download for a client', () => {
  test('reads a Desktop app client', () => {
    const file = JSON.stringify({ installed: { client_id: '1-a.apps.googleusercontent.com', client_secret: 'S', redirect_uris: ['http://localhost'] } });
    expect(parseGoogleClientFile(file)).toEqual({ ok: true, clientId: '1-a.apps.googleusercontent.com', clientSecret: 'S' });
  });

  test('refuses a Web client, a file with no secret, and anything else', () => {
    expect(parseGoogleClientFile(JSON.stringify({ web: { client_id: 'x', client_secret: 'S' } }))).toMatchObject({ ok: false, error: expect.stringMatching(/Desktop app/) });
    expect(parseGoogleClientFile(JSON.stringify({ installed: { client_id: '1-a.apps.googleusercontent.com' } }))).toMatchObject({ ok: false, error: expect.stringMatching(/no client secret/) });
    expect(parseGoogleClientFile('not json')).toMatchObject({ ok: false });
    expect(parseGoogleClientFile('{"hello":1}')).toMatchObject({ ok: false });
  });
});
