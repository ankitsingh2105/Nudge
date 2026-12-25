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
import { decodeEntities } from '../shared/trending-core';
import type { ClickupInboxCreds, Notification, ReplyTarget } from '../shared/types';

// --- Official assigned tasks ---
//
// "Assigned to you" mirrors ClickUp's own My Work → To Do: OPEN tasks assigned
// to the user, of any age. It is a live task list, not a time-based stream, so
// it is NOT clamped by the recency window (the poller exempts this source).
// COMPLETED tasks are excluded: a task with a done-date set (e.g. a year-old
// "live on dev" item) is finished work, not an assignment to act on.

export interface ClickupTask {
  id: string;
  name: string;
  url: string;
  date_updated: string;
  /** Set (epoch-ms string) once the task reaches a done/closed status; null otherwise. */
  date_done?: string | null;
  status?: { status?: string; type?: string };
  creator?: { username?: string };
}

/** True when the task is finished (a done-date stamped, or a done/closed status type). */
export function isTaskDone(task: ClickupTask): boolean {
  if (task.date_done != null && String(task.date_done).trim() !== '') return true;
  const type = task.status?.type;
  return type === 'done' || type === 'closed';
}

/** The status name, lower-cased with spaces/underscores/hyphens evened out. */
function statusName(task: ClickupTask): string {
  return (task.status?.status ?? '').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
}

/**
 * A card that has shipped. In this workspace "live on prod" is a done-type
 * status, so isTaskDone already catches it — but statuses are configured per
 * list, and a list that set it up as an ordinary status would slip through.
 * The name is the rule the user asked for, so it is checked by name too.
 */
export function isLiveOnProd(task: ClickupTask): boolean {
  const name = statusName(task);
  return name === 'live on prod' || name === 'live on production';
}

/** Whether a task is left out of the assigned list: finished, or live on prod. */
export function isTaskHidden(task: ClickupTask): boolean {
  return isTaskDone(task) || isLiveOnProd(task);
}

export function mapAssignedTask(task: ClickupTask): Notification {
  return {
    id: `clickup_assigned:${task.id}`,
    source: 'clickup_assigned',
    title: decodeEntities(task.name),
    preview: task.status?.status ? `Assigned · ${task.status.status}` : 'Assigned to you',
    author: task.creator?.username ?? 'ClickUp',
    tsMs: Number(task.date_updated),
    openUrl: task.url,
    reply: { kind: 'clickup', taskId: task.id },
  };
}

/**
 * A failed ClickUp call. ClickUp answers a bad token with HTTP 401 and a JSON
 * `{ err, ECODE }` body; reading that as an empty result is what made a wrong
 * or dead token look like "nothing assigned", so every non-2xx throws.
 */
export class ClickupApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`clickup HTTP ${status}${code ? ` (${code})` : ''}`);
  }
  /** The token itself was rejected (as opposed to a transient/server failure). */
  get isAuth(): boolean {
    return this.status === 401;
  }
  get isRateLimit(): boolean {
    return this.status === 429;
  }
}

export async function clickupGet<T>(pkToken: string, path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  const res = await fetchImpl(`${CLICKUP_API_BASE}${path}`, { headers: { Authorization: pkToken } });
  if (!res.ok) {
    let code = '';
    try {
      const body = (await res.json()) as { err?: string; ECODE?: string };
      code = body.err ?? body.ECODE ?? '';
    } catch {
      // Non-JSON error body — the status alone is enough.
    }
    throw new ClickupApiError(res.status, code);
  }
  return (await res.json()) as T;
}

/** The token owner's ClickUp identity, resolved once by the poller. */
export interface ClickupSelf {
  id: string;
  username: string;
}

export async function resolveClickupSelf(pkToken: string): Promise<ClickupSelf> {
  const data = await clickupGet<{ user?: { id?: number | string; username?: string } }>(pkToken, '/user');
  const id = data.user?.id;
  if (id == null) throw new Error('clickup /user returned no id');
  return { id: String(id), username: data.user?.username ?? '' };
}

/** A workspace ("team" in the API) this token can see. */
export interface ClickupTeam {
  id: string;
  name: string;
}

/**
 * The workspaces this token can read. Shown to the user after connecting: a
 * personal token only sees the workspaces of the account that generated it, so
 * a token from the wrong account silently shows the wrong (or an empty) world.
 */
export async function listClickupTeams(pkToken: string): Promise<ClickupTeam[]> {
  const data = await clickupGet<{ teams?: { id: string; name?: string }[] }>(pkToken, '/team');
  return (data.teams ?? []).map((t) => ({ id: String(t.id), name: t.name ?? String(t.id) }));
}

/** One page (up to 100 tasks) of the "assigned to me" list, newest-changed first. */
export interface AssignedPage {
  tasks: ClickupTask[];
  lastPage: boolean;
}
export type AssignedPageFetcher = (teamId: string, page: number) => Promise<AssignedPage>;

/** Hard stop on pages per workspace, so a runaway list cannot eat the rate limit. */
const ASSIGNED_MAX_PAGES = 20;
/** How often every page is re-read; in between only the first page is. */
export const ASSIGNED_SWEEP_GAP_MS = 3 * 60_000;

/**
 * Open tasks assigned to the user, across EVERY page of the list.
 *
 * ClickUp returns finished ("live on prod") tasks in this list even with
 * `include_closed=false`, 100 per page, newest-changed first. Reading only the
 * first page showed 21 of 51 open tasks on a 346-task list: the rest sat behind
 * three pages of shipped work. So every page is read — but only every few
 * minutes, because a poll runs every 20s and ClickUp allows 100 requests a
 * minute. Between sweeps the first page alone is read: anything newly assigned,
 * edited or finished has just changed, so it is on that page.
 */
export class AssignedReader {
  private known = new Map<string, ClickupTask>();
  private sweptAt: number | null = null;
  /** Ids first found beyond page one in the last sweep — old work, not news. */
  backlogIds: string[] = [];

  async read(fetchPage: AssignedPageFetcher, teams: ClickupTeam[], now: number, force = false): Promise<Notification[]> {
    const sweep = force || this.sweptAt === null || now - this.sweptAt >= ASSIGNED_SWEEP_GAP_MS;
    if (sweep) {
      const next = new Map<string, ClickupTask>();
      const backlog: string[] = [];
      for (const team of teams) {
        for (let page = 0; page < ASSIGNED_MAX_PAGES; page += 1) {
          const { tasks, lastPage } = await fetchPage(team.id, page);
          for (const task of tasks) {
            if (isTaskHidden(task)) continue;
            next.set(task.id, task);
            if (page > 0) backlog.push(task.id);
          }
          if (lastPage || tasks.length === 0) break;
        }
      }
      // Swapped in only once every page answered: a failed sweep keeps the last good list.
      this.known = next;
      this.backlogIds = backlog;
      this.sweptAt = now;
    } else {
      for (const team of teams) {
        const { tasks } = await fetchPage(team.id, 0);
        for (const task of tasks) {
          if (isTaskHidden(task)) this.known.delete(task.id);
          else this.known.set(task.id, task);
        }
      }
    }
    return [...this.known.values()].map(mapAssignedTask);
  }
}

/** The reader's page call against the real API. */
export function liveAssignedPages(pkToken: string, selfId: string): AssignedPageFetcher {
  return async (teamId, page) => {
    const params = new URLSearchParams({
      order_by: 'updated',
      subtasks: 'true',
      include_closed: 'false',
      page: String(page),
    });
    params.append('assignees[]', selfId);
    const data = await clickupGet<{ tasks?: ClickupTask[]; last_page?: boolean }>(
      pkToken,
      `/team/${teamId}/task?${params.toString()}`,
    );
    return { tasks: data.tasks ?? [], lastPage: data.last_page !== false };
  };
}

// --- Private inbox mentions ---
//
// OPTIONAL. Mentions normally come from the official API (clickup-mentions.ts
// scans comments on recently updated tasks). This is the web Inbox's private,
// regional "frontdoor" endpoint, kept as an extra source. These shapes were captured from a real logged-in
// request (POST .../inbox/v3/workspaces/{id}/notifications/bundles/search):
//   response = { resources: Task[], users: User[], notificationBundleGroups: [{ notificationBundles: Bundle[] }] }
// The `Authorization` bearer here is a SHORT-LIVED access token, so a 401/403
// is routine expiry → surfaced as re-auth, not a crash.

/** The request body: uncleared activity bundles that mention me. */
const INBOX_SEARCH_BODY = {
  filteredBy: {
    bundleType: 'activity',
    status: 'uncleared',
    saved: false,
    assignedToMe: false,
    mentioned: true,
    unread: false,
    reminders: false,
  },
  pagination: {},
};

interface InboxResource {
  id: string;
  name?: string;
  entityResourceName?: string;
}
interface InboxUser {
  id: number | string;
  username?: string;
  name?: string;
}
interface InboxBundle {
  id: string;
  rootEntityResourceName?: string;
  hasMention?: boolean;
  previewNotification?: {
    id?: string;
    userId?: string | number;
    historyItem?: { actorId?: string; comment?: { text?: string } };
  };
}
interface InboxResponse {
  resources?: InboxResource[];
  users?: InboxUser[];
  notificationBundleGroups?: { notificationBundles?: InboxBundle[] }[];
}

/** The ISO timestamp embedded at the front of a previewNotification id. */
function bundleTsMs(bundle: InboxBundle): number {
  const iso = (bundle.previewNotification?.id ?? '').split('#')[0];
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Date.now() : t;
}

/** Last segment of a `clickup:task:WS:TASKID` / `clickup:user::UID` name. */
function idTail(resourceName: string | undefined): string {
  if (!resourceName) return '';
  const parts = resourceName.split(':');
  return parts[parts.length - 1] ?? '';
}

export function mapInboxBundle(
  bundle: InboxBundle,
  resourceByName: Map<string, InboxResource>,
  userById: Map<string, InboxUser>,
): Notification {
  const root = bundle.rootEntityResourceName ?? '';
  const taskId = idTail(root);
  const task = resourceByName.get(root);
  const actorId = idTail(bundle.previewNotification?.historyItem?.actorId);
  const user =
    userById.get(actorId) || userById.get(String(bundle.previewNotification?.userId ?? ''));
  const author = user?.username || user?.name || 'ClickUp';
  const commentText = bundle.previewNotification?.historyItem?.comment?.text;
  const taskName = task?.name;
  return {
    id: `clickup_mention:${bundle.id}`,
    source: 'clickup_mention',
    title: taskName || 'ClickUp mention',
    preview: commentText || (taskName ? `Mentioned you on “${taskName}”` : 'Mentioned you'),
    author,
    tsMs: bundleTsMs(bundle),
    openUrl: taskId ? `https://app.clickup.com/t/${taskId}` : '',
    reply: { kind: 'clickup', taskId },
  };
}

/** The real header names the web Inbox sends. */
export function buildInboxHeaders(inbox: ClickupInboxCreds): Record<string, string> {
  return {
    Authorization: inbox.authorization,
    'X-CSRF': inbox.csrf,
    sessionId: inbox.sessionId,
    'X-Workspace-ID': inbox.workspaceId,
    Accept: 'application/json',
    'Content-Type': 'application/json',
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
  const url = `https://${inbox.host}/inbox/v3/workspaces/${encodeURIComponent(inbox.workspaceId)}/notifications/bundles/search`;
  let res: Awaited<ReturnType<typeof fetch>>;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: buildInboxHeaders(inbox),
      body: JSON.stringify(INBOX_SEARCH_BODY),
    });
  } catch {
    return { items: [] };
  }
  if (res.status === 401 || res.status === 403) return { reauth: true };
  if (!res.ok) return { items: [] };

  const data = (await res.json()) as InboxResponse;
  const resourceByName = new Map<string, InboxResource>();
  for (const r of data.resources ?? []) {
    if (r.entityResourceName) resourceByName.set(r.entityResourceName, r);
  }
  const userById = new Map<string, InboxUser>();
  for (const u of data.users ?? []) userById.set(String(u.id), u);

  const items = (data.notificationBundleGroups ?? [])
    .flatMap((group) => group.notificationBundles ?? [])
    .filter((bundle) => bundle.hasMention)
    .map((bundle) => mapInboxBundle(bundle, resourceByName, userById));
  return { items };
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
