/**
 * ClickUp @mentions from the OFFICIAL API, using only the stable `pk_` token.
 *
 * ClickUp has no "my mentions" endpoint, but a comment's body is structured: an
 * @mention is a `{ type: 'tag', user: { id } }` part, and posting a comment
 * bumps the task's `date_updated`. So the scanner asks each workspace for the
 * tasks that changed since the last look, reads the comments of just those
 * tasks, and keeps the ones that tag the user (or are assigned to them).
 *
 * This replaces the private web-inbox route as the default: that one needs four
 * header values copied out of DevTools and its bearer expires within hours.
 *
 * ClickUp allows 100 requests/minute per token, so the scanner works to a
 * per-scan budget and carries the rest over. The newest-changed tasks are read
 * first, so a live mention is never stuck behind the first-run backfill.
 */
import { clickupGet } from './clickup';
import { decodeEntities } from '../shared/trending-core';
import type { ClickupTeam } from './clickup';
import type { Notification } from '../shared/types';

export interface CommentPart {
  type?: string;
  text?: string;
  user?: { id?: number | string };
}

export interface ClickupComment {
  id: string | number;
  comment?: CommentPart[];
  comment_text?: string;
  user?: { id?: number | string; username?: string };
  /** Set when the comment is assigned to someone ("assigned comment"). */
  assignee?: { id?: number | string } | null;
  date: string | number;
  reply_count?: number | string;
}

/** The slice of a task the scanner needs. */
export interface TaskRef {
  id: string;
  name: string;
  url: string;
  dateUpdated: number;
}

/** The three calls the scanner makes — injectable so it is unit tested offline. */
export interface MentionApi {
  updatedTasks(teamId: string, sinceMs: number): Promise<TaskRef[]>;
  comments(taskId: string): Promise<ClickupComment[]>;
  replies(commentId: string): Promise<ClickupComment[]>;
}

/** Whether a comment is aimed at the user: tags them, or is assigned to them. */
export function commentMentionsUser(comment: ClickupComment, selfId: string): boolean {
  if (String(comment.user?.id ?? '') === selfId) return false; // your own comment
  if (comment.assignee && String(comment.assignee.id ?? '') === selfId) return true;
  return (comment.comment ?? []).some((part) => part.type === 'tag' && String(part.user?.id ?? '') === selfId);
}

/** `parentId` is the top-level comment when `comment` is a threaded reply. */
export function mapCommentMention(comment: ClickupComment, task: TaskRef, parentId?: string): Notification {
  const text = (comment.comment_text ?? '').trim();
  return {
    id: `clickup_mention:${comment.id}`,
    source: 'clickup_mention',
    title: task.name,
    preview: text || 'Mentioned you',
    author: comment.user?.username ?? 'ClickUp',
    tsMs: Number(comment.date),
    openUrl: `${task.url}?comment=${parentId ?? comment.id}`,
    reply: { kind: 'clickup', taskId: task.id },
  };
}

/** Re-list this far behind the cursor so a task updated mid-scan is not missed. */
const OVERLAP_MS = 120_000;
/** Pages of 100 changed tasks to read per workspace per scan. */
const MAX_PAGES = 6;

export class MentionScanner {
  /** task id → the `date_updated` its comments were last read at. */
  private scannedAt = new Map<string, number>();
  /** comment id → the reply count its thread was last read at. */
  private replyCounts = new Map<string, number>();
  private found = new Map<string, Notification>();
  /** Tasks still to read, newest-changed first. */
  private queue: TaskRef[] = [];
  private cursor: number | null = null;

  /** Tasks waiting to be read (non-zero while the first-run backfill is under way). */
  get pending(): number {
    return this.queue.length;
  }

  /**
   * One scan step. Lists what changed, reads up to `budget` requests' worth of
   * comments, and returns every mention found so far inside the window. Throws
   * what the API throws (a rate-limit or a dead token); the queue survives, so
   * the next scan simply carries on.
   */
  async scan(
    api: MentionApi,
    selfId: string,
    teams: ClickupTeam[],
    now: number,
    windowMs: number,
    budget = 15,
  ): Promise<Notification[]> {
    const windowStart = now - windowMs;
    const since = this.cursor === null ? windowStart : this.cursor - OVERLAP_MS;

    const listed: TaskRef[] = [];
    for (const team of teams) listed.push(...(await api.updatedTasks(team.id, since)));
    this.cursor = now;

    const changed = listed
      .filter((task) => task.dateUpdated > (this.scannedAt.get(task.id) ?? 0))
      .sort((a, b) => b.dateUpdated - a.dateUpdated);
    if (changed.length > 0) {
      const changedIds = new Set(changed.map((task) => task.id));
      this.queue = [...changed, ...this.queue.filter((task) => !changedIds.has(task.id))];
    }

    let left = budget;
    while (left > 0 && this.queue.length > 0) {
      const task = this.queue[0];
      left -= 1;
      const comments = await api.comments(task.id);
      let complete = true;

      for (const comment of comments) {
        const id = String(comment.id);
        if (Number(comment.date) >= windowStart && commentMentionsUser(comment, selfId)) {
          this.found.set(`clickup_mention:${id}`, mapCommentMention(comment, task));
        }

        const replies = Number(comment.reply_count ?? 0);
        const known = this.replyCounts.get(id);
        // A thread is read when it grows. The first time a comment is seen, only
        // a recent one is opened — otherwise the backfill would open every old
        // thread in the workspace.
        const read = known === undefined ? replies > 0 && Number(comment.date) >= windowStart : replies > known;
        if (!read) {
          this.replyCounts.set(id, replies);
          continue;
        }
        if (left <= 0) {
          complete = false; // out of budget mid-task: re-read it next scan
          break;
        }
        left -= 1;
        for (const reply of await api.replies(id)) {
          if (Number(reply.date) >= windowStart && commentMentionsUser(reply, selfId)) {
            this.found.set(`clickup_mention:${reply.id}`, mapCommentMention(reply, task, id));
          }
        }
        this.replyCounts.set(id, replies);
      }

      if (!complete) break;
      this.scannedAt.set(task.id, task.dateUpdated);
      this.queue.shift();
    }

    for (const [id, item] of this.found) {
      if (item.tsMs < windowStart) this.found.delete(id);
    }
    return [...this.found.values()];
  }
}

interface ApiTask {
  id: string;
  name?: string;
  url?: string;
  date_updated?: string;
}

/** The scanner's calls against the real API. */
export function liveMentionApi(pkToken: string): MentionApi {
  return {
    async updatedTasks(teamId, sinceMs) {
      const out: TaskRef[] = [];
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const params = new URLSearchParams({
          order_by: 'updated',
          subtasks: 'true',
          include_closed: 'true',
          date_updated_gt: String(Math.max(0, Math.floor(sinceMs))),
          page: String(page),
        });
        const data = await clickupGet<{ tasks?: ApiTask[]; last_page?: boolean }>(
          pkToken,
          `/team/${teamId}/task?${params.toString()}`,
        );
        for (const task of data.tasks ?? []) {
          out.push({
            id: task.id,
            name: decodeEntities(task.name ?? 'ClickUp task'),
            url: task.url ?? `https://app.clickup.com/t/${task.id}`,
            dateUpdated: Number(task.date_updated ?? 0),
          });
        }
        if (data.last_page !== false || (data.tasks ?? []).length === 0) break;
      }
      return out;
    },
    async comments(taskId) {
      const data = await clickupGet<{ comments?: ClickupComment[] }>(pkToken, `/task/${taskId}/comment`);
      return data.comments ?? [];
    },
    async replies(commentId) {
      const data = await clickupGet<{ comments?: ClickupComment[]; replies?: ClickupComment[] }>(
        pkToken,
        `/comment/${commentId}/reply`,
      );
      return data.comments ?? data.replies ?? [];
    },
  };
}
