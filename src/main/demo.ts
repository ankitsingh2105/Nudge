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
