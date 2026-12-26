/**
 * Smart search history for ClickUp: a one-time read of the last ~6 months —
 * every task assigned to you (open or closed) and every comment that tags you
 * or is assigned to you.
 *
 * ClickUp has no "my mentions" call, so comments are read task by task. That
 * is slow by nature and shares the token's 100-requests-a-minute limit with
 * the live checks, so this paces itself at about one call a second, waits out
 * rate limits, and reports the tasks it has finished so a restart resumes
 * instead of starting over.
 */
import { decodeEntities } from '../shared/trending-core';
import type { Notification } from '../shared/types';
import { ClickupApiError, clickupGet, mapAssignedTask, type ClickupTask } from './clickup';
import { commentMentionsUser, mapCommentMention, type ClickupComment, type TaskRef } from './clickup-mentions';

/** The calls the backfill makes — injectable so it is tested offline. */
export interface BackfillApi {
  /** One page (100) of tasks updated since `sinceMs`, newest first; `assignee` narrows to that user. */
  tasks(teamId: string, sinceMs: number, page: number, assignee?: string): Promise<{ tasks: ClickupTask[]; lastPage: boolean }>;
  /** One page (25) of a task's comments, newest first; `before` continues below that comment. */
  comments(taskId: string, before?: { id: string; date: number }): Promise<ClickupComment[]>;
  replies(commentId: string): Promise<ClickupComment[]>;
  /** Wait between calls (a no-op in tests). */
  pause(ms: number): Promise<void>;
}

export const TASK_PAGES_MAX = 150; // 15,000 tasks per workspace
const COMMENT_PAGES_MAX = 8; // 200 comments per task
const GAP_MS = 1100;

export function liveBackfillApi(pkToken: string): BackfillApi {
  return {
    async tasks(teamId, sinceMs, page, assignee) {
      const params = new URLSearchParams({
        order_by: 'updated',
        subtasks: 'true',
        include_closed: 'true',
        date_updated_gt: String(Math.floor(sinceMs)),
        page: String(page),
      });
      if (assignee !== undefined) params.append('assignees[]', assignee);
      const data = await clickupGet<{ tasks?: ClickupTask[]; last_page?: boolean }>(pkToken, `/team/${teamId}/task?${params.toString()}`);
      return { tasks: data.tasks ?? [], lastPage: data.last_page !== false || (data.tasks ?? []).length === 0 };
    },
    async comments(taskId, before) {
      const q = before ? `?start=${before.date}&start_id=${encodeURIComponent(before.id)}` : '';
      return (await clickupGet<{ comments?: ClickupComment[] }>(pkToken, `/task/${taskId}/comment${q}`)).comments ?? [];
    },
    async replies(commentId) {
      const data = await clickupGet<{ comments?: ClickupComment[]; replies?: ClickupComment[] }>(pkToken, `/comment/${commentId}/reply`);
      return data.comments ?? data.replies ?? [];
    },
    pause: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

export interface BackfillHooks {
  onBatch(items: Notification[]): void;
  progress(step: string): void;
  /** Task ids whose comments were already read in an earlier run. */
  done: Set<string>;
  /** Called after each task's comments are read, so the caller can save progress. */
  taskDone(taskId: string): void;
  /** Stop early (app quitting, credentials changed). */
  cancelled?: () => boolean;
}

/** Returns true when everything was read, false when it was cancelled part-way. */
export async function backfillClickup(
  api: BackfillApi,
  selfId: string,
  teamIds: string[],
  sinceMs: number,
  hooks: BackfillHooks,
): Promise<boolean> {
  const stop = () => hooks.cancelled?.() === true;
  // One call at a time, spaced out; a rate-limit answer waits a minute and tries again.
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let tries = 0; ; tries += 1) {
      try {
        const out = await fn();
        await api.pause(GAP_MS);
        return out;
      } catch (err) {
        if (!(err instanceof ClickupApiError) || !err.isRateLimit || tries >= 5) throw err;
        await api.pause(60_000);
      }
    }
  };

  for (const teamId of teamIds) {
    // 1. Tasks assigned to you, open or closed.
    for (let page = 0; page < TASK_PAGES_MAX; page += 1) {
      if (stop()) return false;
      const { tasks, lastPage } = await call(() => api.tasks(teamId, sinceMs, page, selfId));
      if (tasks.length > 0) hooks.onBatch(tasks.map(mapAssignedTask));
      hooks.progress(`ClickUp assigned tasks · page ${page + 1}`);
      if (lastPage) break;
    }

    // 2. Every task touched in the window, then its comments.
    const refs: TaskRef[] = [];
    for (let page = 0; page < TASK_PAGES_MAX; page += 1) {
      if (stop()) return false;
      const { tasks, lastPage } = await call(() => api.tasks(teamId, sinceMs, page));
      for (const t of tasks) {
        refs.push({ id: t.id, name: decodeEntities(t.name ?? 'ClickUp task'), url: t.url ?? `https://app.clickup.com/t/${t.id}`, dateUpdated: Number(t.date_updated ?? 0) });
      }
      hooks.progress(`ClickUp · listing tasks (${refs.length})`);
      if (lastPage) break;
    }

    let n = 0;
    for (const task of refs) {
      n += 1;
      if (hooks.done.has(task.id)) continue;
      if (stop()) return false;
      const found: Notification[] = [];
      let before: { id: string; date: number } | undefined;
      try {
        for (let page = 0; page < COMMENT_PAGES_MAX; page += 1) {
          const comments = await call(() => api.comments(task.id, before));
          for (const c of comments) {
            if (Number(c.date) >= sinceMs && commentMentionsUser(c, selfId)) found.push(mapCommentMention(c, task));
            if (Number(c.reply_count ?? 0) > 0) {
              const replies = await call(() => api.replies(String(c.id)));
              for (const r of replies) {
                if (Number(r.date) >= sinceMs && commentMentionsUser(r, selfId)) found.push(mapCommentMention(r, task, String(c.id)));
              }
            }
          }
          const oldest = comments[comments.length - 1];
          if (comments.length < 25 || oldest === undefined || Number(oldest.date) < sinceMs) break;
          before = { id: String(oldest.id), date: Number(oldest.date) };
        }
      } catch (err) {
        // One unreadable task (deleted, no access) must not end the whole backfill; a bad token must.
        if (err instanceof ClickupApiError && (err.isAuth || err.isRateLimit)) throw err;
      }
      if (found.length > 0) hooks.onBatch(found);
      hooks.taskDone(task.id);
      hooks.progress(`ClickUp comments · task ${n} of ${refs.length}`);
    }
  }
  return true;
}
