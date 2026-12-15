/**
 * ClickUp client. Two very different sources:
 *   - Assigned tasks via the OFFICIAL API with the long-lived `pk_` token.
 *   - Mentions via the PRIVATE inbox endpoint with browser-session creds that
 *     expire (a 401 means "re-auth", surfaced to the panel, not a crash).
 * Replies go through the official comment API with the `pk_` token.
 *
 * The mappers, header builder and reauth classification are unit tested. The
 * live fetches — official host/filters and, especially, the private inbox host
 * / path / header names — are confirmed by a smoke run with real creds; the
 * inbox shape below is the reference-CLI shape and is marked provisional.
 */
import { CLICKUP_API_BASE } from '../shared/config';
import type { ClickupInboxCreds, Notification, ReplyTarget } from '../shared/types';

/** PROVISIONAL: confirm host + path + query from one real logged-in request. */
const CLICKUP_INBOX_URL = 'https://app.clickup.com/notifications/v1/notifications';

/** Only surface assigned tasks touched within this many days — hide stale ones. */
export const ASSIGNED_RECENT_DAYS = 14;

// --- Official assigned tasks ---

export interface ClickupTask {
  id: string;
  name: string;
  url: string;
  date_updated: string;
  status?: { status?: string };
  creator?: { username?: string };
}

export function mapAssignedTask(task: ClickupTask): Notification {
  return {
    id: `clickup_assigned:${task.id}`,
    source: 'clickup_assigned',
    title: task.name,
    preview: task.status?.status ? `Assigned · ${task.status.status}` : 'Assigned to you',
    author: task.creator?.username ?? 'ClickUp',
    tsMs: Number(task.date_updated),
    openUrl: task.url,
    reply: { kind: 'clickup', taskId: task.id },
  };
}

async function clickupGet<T>(pkToken: string, path: string): Promise<T> {
  const res = await fetch(`${CLICKUP_API_BASE}${path}`, { headers: { Authorization: pkToken } });
  return (await res.json()) as T;
}

/** The token owner's ClickUp user id, resolved once by the poller. */
export async function resolveClickupSelfId(pkToken: string): Promise<string> {
  const data = await clickupGet<{ user?: { id?: number | string } }>(pkToken, '/user');
  const id = data.user?.id;
  if (id == null) throw new Error('clickup /user returned no id');
  return String(id);
}

/** Tasks assigned to the user across their teams. Live-smoke verified. */
export async function fetchAssigned(pkToken: string, selfId: string): Promise<Notification[]> {
  const teams = await clickupGet<{ teams?: { id: string }[] }>(pkToken, '/team');
  const cutoff = Date.now() - ASSIGNED_RECENT_DAYS * 86_400_000;
  const out: Notification[] = [];
  for (const team of teams.teams ?? []) {
    const params = new URLSearchParams({ order_by: 'updated', subtasks: 'true' });
    params.append('assignees[]', selfId);
    // Ask the API for recent-only; also filter client-side in case it is ignored.
    params.set('date_updated_gt', String(cutoff));
    const data = await clickupGet<{ tasks?: ClickupTask[] }>(pkToken, `/team/${team.id}/task?${params.toString()}`);
    for (const task of data.tasks ?? []) {
      const n = mapAssignedTask(task);
      if (n.tsMs >= cutoff) out.push(n);
    }
  }
  return out;
}

// --- Private inbox mentions ---

export interface ClickupInboxItem {
  id: string;
  task_id: string;
  text: string;
  date: number;
  author?: { username?: string };
  task_url?: string;
}

export function mapInboxItem(item: ClickupInboxItem): Notification {
  return {
    id: `clickup_mention:${item.id}`,
    source: 'clickup_mention',
    title: 'ClickUp mention',
    preview: item.text,
    author: item.author?.username ?? 'ClickUp',
    tsMs: item.date,
    openUrl: item.task_url ?? '',
    reply: { kind: 'clickup', taskId: item.task_id },
  };
}

/** PROVISIONAL header names — confirm against a real logged-in request. */
export function buildInboxHeaders(inbox: ClickupInboxCreds): Record<string, string> {
  return {
    Authorization: inbox.authorization,
    'X-Csrf-Token': inbox.csrf,
    'X-Session-Id': inbox.sessionId,
  };
}

export type InboxResult = { items: Notification[] } | { reauth: true };

/**
 * Private inbox mentions. A 401/403 means the session creds expired → signal
 * re-auth. Any other failure returns an empty list so Slack and assigned keep
 * working. `fetchImpl` is injectable for tests.
 */
export async function fetchInboxMentions(
  inbox: ClickupInboxCreds,
  fetchImpl: typeof fetch = fetch,
): Promise<InboxResult> {
  const url = `${CLICKUP_INBOX_URL}?workspace_id=${encodeURIComponent(inbox.workspaceId)}`;
  let res: Awaited<ReturnType<typeof fetch>>;
  try {
    res = await fetchImpl(url, { headers: buildInboxHeaders(inbox) });
  } catch {
    return { items: [] };
  }
  if (res.status === 401 || res.status === 403) return { reauth: true };
  if (!res.ok) return { items: [] };

  const data = (await res.json()) as { notifications?: ClickupInboxItem[] };
  return { items: (data.notifications ?? []).map(mapInboxItem) };
}

// --- Reply ---

export async function postClickupComment(
  pkToken: string,
  target: Extract<ReplyTarget, { kind: 'clickup' }>,
  text: string,
): Promise<void> {
  const res = await fetch(`${CLICKUP_API_BASE}/task/${target.taskId}/comment`, {
    method: 'POST',
    headers: { Authorization: pkToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ comment_text: text, notify_all: false }),
  });
  if (!res.ok) {
    throw new Error(`clickup comment failed: HTTP ${res.status}`);
  }
}
