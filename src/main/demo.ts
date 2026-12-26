/**
 * `--demo`: made-up Slack and ClickUp items so the panel can be shown off in
 * screenshots and videos without anyone's real messages. Never on otherwise.
 */
import type { Notification } from '../shared/types';

export const DEMO = process.argv.includes('--demo');

const MIN = 60_000;

export function demoFeed(now = Date.now()): Notification[] {
  const slack = (id: string, title: string, author: string, preview: string, ago: number): Notification => ({
    id: `slack:demo:${id}`,
    source: 'slack',
    title,
    author,
    preview,
    tsMs: now - ago * MIN,
    openUrl: 'https://slack.com',
    reply: { kind: 'slack', channel: `CDEMO${id}`, threadTs: '1' },
  });
  const clickup = (id: string, source: Notification['source'], title: string, author: string, preview: string, ago: number) =>
    ({
      id: `clickup:demo:${id}`,
      source,
      title,
      author,
      preview,
      tsMs: now - ago * MIN,
      openUrl: 'https://app.clickup.com',
      reply: { kind: 'clickup', taskId: `demo${id}` },
    }) as Notification;
  return [
    slack('1', 'Direct message', 'Maya Chen', 'can you take a look at the release notes before 4?', 2),
    slack('2', '#design', 'Leo Park', '@you the new onboarding screens are up — thoughts?', 9),
    slack('3', 'Group message', 'Sam Rivera', 'lunch at 1? the new place on 5th', 21),
    slack('4', '#engineering', 'Priya Nair', '@you deploy is green, can you confirm on staging?', 48),
    slack('5', 'Direct message', 'Jordan Lee', 'thanks for the quick fix yesterday 🙌', 190),
    clickup('1', 'clickup_mention', 'Checkout page polish', 'Maya Chen', '@you the button copy needs a final call', 14),
    clickup('2', 'clickup_assigned', 'Write the launch FAQ', 'Leo Park', 'assigned to you · due Friday', 75),
    clickup('3', 'clickup_mention', 'Search results are slow', 'Priya Nair', '@you profiling shows the index is cold', 260),
  ];
}

/** Every source shown as connected, so the demo panel has no warning marks. */
export function demoStatus(now = Date.now()): import('../shared/types').AppStatus {
  const ok = (detail: string, count: number) => ({ state: 'ok' as const, detail, count, checkedAt: now });
  return {
    slack: ok('connected as @you', 5),
    clickupAssigned: ok('connected · workspace: Acme', 1),
    clickupMentions: ok('connected · workspace: Acme', 2),
  };
}

/** A made-up week of meetings, the first one about to start and ringing. */
export function demoCalendar(now = Date.now()): import('../shared/types').CalendarState {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const at = (d: number, h: number, m = 0) => day.getTime() + d * 86_400_000 + (h * 60 + m) * 60_000;
  const soon = Math.ceil((now + 6 * 60_000) / 60_000) * 60_000;
  const ev = (id: string, title: string, start: number, mins: number) => ({
    id: `demo-${id}`,
    title,
    startMs: start,
    endMs: start + mins * 60_000,
    allDay: false,
    joinUrl: 'https://meet.google.com',
    openUrl: null,
    location: '',
  });
  return {
    connected: true,
    source: 'google',
    name: 'you@acme.com',
    events: [
      ev('1', 'Design review', soon, 30),
      ev('2', 'Product sync', at(1, 11), 45),
      ev('3', 'Team catch-up', at(2, 10), 60),
      ev('4', 'Daily stand-up', at(2, 11, 30), 15),
      ev('5', '1:1 with Maya', at(3, 15), 30),
    ],
    ringing: ['demo-1'],
    error: null,
    fetchedAt: now,
  };
}

/** A made-up search, so the search screen can be shown without anyone's history. */
export function demoSearch(query: string, now = Date.now()): import('../shared/history-core').SearchResult {
  if (!query.trim()) return { hits: [], people: [], about: '', latest: false };
  const DAY = 86_400_000;
  const hit = (id: string, title: string, author: string, preview: string, daysAgo: number, score: number) => {
    const item: Notification = {
      id: `slack:demo:s${id}`,
      source: 'slack',
      title,
      author,
      preview,
      tsMs: now - daysAgo * DAY,
      openUrl: 'https://slack.com',
      reply: { kind: 'slack', channel: `CDEMOS${id}`, threadTs: '1' },
    };
    return { item, score };
  };
  return {
    hits: [
      hit('1', '#team', 'Maya Chen', 'let’s move our 1 on 1s to Thursday mornings from next week', 19, 0.71),
      hit('2', 'Direct message', 'Maya Chen', 'can we do our one-on-one after the design review instead?', 41, 0.63),
      hit('3', 'Direct message', 'Priya Nair', 'did you see @Maya Chen’s note? Thursday works for me', 18, 0.52),
    ],
    people: ['Maya Chen'],
    about: 'the one-on-one meeting',
    latest: false,
  };
}

export function demoHistoryStatus(now = Date.now()): import('../shared/history-core').HistoryStatus {
  return { count: 1284, embedded: 1284, oldestMs: now - 180 * 86_400_000, backfill: null, error: null };
}

export const DEMO_ANSWER =
  'Maya said she wants to move the 1:1s to Thursday mornings from next week, and earlier asked to do one after the design review.';
