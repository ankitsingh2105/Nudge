/**
 * Smart search history. Every Slack and ClickUp item Nudge sees is kept here
 * for good (the feed itself only shows 14 days), plus a one-time 6-month
 * backfill from Slack. Each item is embedded once with MiniLM.
 *
 * On disk, in the app's data folder:
 *   nudge-history.json  — the items, append-only, plus backfill state
 *   nudge-history.vec   — their vectors, 384 float32s each, in the same order
 * Items are only ever appended, so vector i always belongs to item i.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { embed, EMBED_DIMS } from './embed';
import { dataPath } from './store';
import { backfillClickup, liveBackfillApi } from './clickup-backfill';
import { log } from './log';
import { getSettings } from './settings';
import { backfillSlack, type SlackSelf } from './slack';
import {
  embeddingText,
  normalizeForEmbedding,
  parseQuery,
  rankHistory,
  type HistItem,
  type HistoryStatus,
  type SearchResult,
} from '../shared/history-core';

export const BACKFILL_DAYS = 180;
const EMBED_BATCH = 32;

interface Persisted {
  items: HistItem[];
  slackBackfillDoneAt?: number;
  clickupBackfillDoneAt?: number;
  /** Tasks whose comments the ClickUp backfill has already read (cleared once it finishes). */
  clickupTasksDone?: string[];
}

let items: HistItem[] = [];
let ids = new Set<string>();
let vectors: Float32Array[] = [];
let slackBackfillDoneAt: number | undefined;
let clickupBackfillDoneAt: number | undefined;
let clickupTasksDone = new Set<string>();
let clickupStep: string | null = null;
let loaded = false;
let backfillStep: string | null = null;
let embedError: string | null = null;

const file = (ext: string) => dataPath(`nudge-history.${ext}`);

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    if (existsSync(file('json'))) {
      const data = JSON.parse(readFileSync(file('json'), 'utf8')) as Persisted;
      items = data.items ?? [];
      slackBackfillDoneAt = data.slackBackfillDoneAt;
      clickupBackfillDoneAt = data.clickupBackfillDoneAt;
      clickupTasksDone = new Set(data.clickupTasksDone ?? []);
    }
    if (existsSync(file('vec'))) {
      const buf = readFileSync(file('vec'));
      const all = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
      const n = Math.min(items.length, Math.floor(all.length / EMBED_DIMS));
      vectors = Array.from({ length: n }, (_, i) => all.slice(i * EMBED_DIMS, (i + 1) * EMBED_DIMS));
      // A crash mid-write can leave a partial vector: rewrite to the whole ones.
      if (n * EMBED_DIMS * 4 !== buf.byteLength) writeFileSync(file('vec'), Buffer.from(new Float32Array(vectors.flatMap((v) => [...v])).buffer));
    }
  } catch (err) {
    log('history', `could not read the history, starting fresh: ${String(err)}`);
    items = [];
    vectors = [];
  }
  ids = new Set(items.map((i) => i.id));
}

let saveTimer: NodeJS.Timeout | null = null;
function saveSoon(): void {
  if (saveTimer !== null) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const data: Persisted = { items, slackBackfillDoneAt, clickupBackfillDoneAt, clickupTasksDone: [...clickupTasksDone] };
    writeFileSync(file('json'), JSON.stringify(data), 'utf8');
  }, 2000);
}

/** Keep these items (new ones only) and embed them in the background. */
export function addToHistory(incoming: HistItem[]): void {
  load();
  let added = 0;
  for (const item of incoming) {
    if (ids.has(item.id)) continue;
    ids.add(item.id);
    items.push(item);
    added += 1;
  }
  if (added === 0) return;
  saveSoon();
  void embedPending();
}

let embedding = false;
async function embedPending(): Promise<void> {
  if (embedding) return;
  embedding = true;
  try {
    while (vectors.length < items.length) {
      const batch = items.slice(vectors.length, vectors.length + EMBED_BATCH);
      const vs = await embed(batch.map(embeddingText));
      appendFileSync(file('vec'), Buffer.from(new Float32Array(vs.flatMap((v) => [...v])).buffer));
      vectors.push(...vs);
      embedError = null;
      await new Promise((r) => setImmediate(r)); // let the app breathe between batches
    }
  } catch (err) {
    embedError = err instanceof Error ? err.message : String(err);
    log('history', `embedding failed: ${embedError}`);
  } finally {
    embedding = false;
  }
}

/** The one-time Slack backfill. Safe to call every poll: it runs once, ever. */
let backfilling = false;
export function maybeBackfillSlack(token: string, self: SlackSelf): void {
  load();
  if (backfilling || slackBackfillDoneAt !== undefined) return;
  backfilling = true;
  const since = Date.now() - BACKFILL_DAYS * 86_400_000;
  log('history', `Slack backfill started — last ${BACKFILL_DAYS} days`);
  void backfillSlack(token, self, since, addToHistory, (step) => (backfillStep = step))
    .then(() => {
      slackBackfillDoneAt = Date.now();
      saveSoon();
      log('history', `Slack backfill done — ${items.length} items in history`);
    })
    .catch((err) => log('history', `Slack backfill stopped: ${String(err)} — will retry on next start`))
    .finally(() => {
      backfilling = false;
      backfillStep = null;
    });
}

/**
 * The one-time ClickUp backfill: assigned tasks and comments that mention you,
 * last 180 days. Safe to call every poll. It is slow (comments are read task
 * by task), so finished tasks are remembered and a restart resumes.
 */
let clickupRunning = false;
let clickupRetryAfter = 0;
export function maybeBackfillClickup(token: string, selfId: string, teamIds: string[]): void {
  load();
  if (clickupRunning || clickupBackfillDoneAt !== undefined || teamIds.length === 0 || Date.now() < clickupRetryAfter) return;
  clickupRunning = true;
  const since = Date.now() - BACKFILL_DAYS * 86_400_000;
  log('history', `ClickUp backfill started — last ${BACKFILL_DAYS} days${clickupTasksDone.size > 0 ? ` (resuming, ${clickupTasksDone.size} tasks already read)` : ''}`);
  void backfillClickup(liveBackfillApi(token), selfId, teamIds, since, {
    onBatch: addToHistory,
    progress: (step) => (clickupStep = step),
    done: clickupTasksDone,
    taskDone: (id) => {
      clickupTasksDone.add(id);
      saveSoon();
    },
  })
    .then(() => {
      clickupBackfillDoneAt = Date.now();
      clickupTasksDone = new Set();
      saveSoon();
      log('history', `ClickUp backfill done — ${items.length} items in history`);
    })
    .catch((err) => {
      clickupRetryAfter = Date.now() + 10 * 60_000;
      log('history', `ClickUp backfill stopped: ${String(err)} — will resume in 10 minutes`);
    })
    .finally(() => {
      clickupRunning = false;
      clickupStep = null;
    });
}

export function historyStatus(): HistoryStatus {
  load();
  return {
    count: items.length,
    embedded: vectors.length,
    oldestMs: items.length > 0 ? Math.min(...items.map((i) => i.tsMs)) : null,
    backfill: backfilling ? (backfillStep ?? 'starting') : clickupRunning ? (clickupStep ?? 'ClickUp · starting') : null,
    error: embedError,
  };
}

export async function searchHistory(query: string): Promise<SearchResult> {
  load();
  const q = query.trim();
  if (q === '') return { hits: [], people: [], about: '', latest: false };
  const muted = new Set((getSettings().mutedSlackChannels ?? []).map((c) => c.id));
  const visible = items.map((it, i) => ({ it, v: vectors[i] ?? null })).filter(({ it }) => !(it.reply.kind === 'slack' && muted.has(it.reply.channel)));
  const authors = [...new Set(visible.map(({ it }) => it.author))];
  const { people, about, latest } = parseQuery(q, authors);
  const queryVector = about !== '' ? ((await embed([normalizeForEmbedding(about)]))[0] ?? null) : null;
  const hits = rankHistory(
    visible.map(({ it }) => it),
    visible.map(({ v }) => v),
    queryVector,
    people,
    about,
    Date.now(),
    25,
    latest,
  );
  return { hits, people, about, latest };
}
