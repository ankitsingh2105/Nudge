/**
 * Trending lists: GitHub's daily trending repos and Hugging Face's trending
 * models. Both are public (no account, no token), and each keeps one top-N
 * snapshot (ten repos, five models) per calendar day in its own file.
 *
 * History only exists from the first day this ran — neither site publishes past
 * lists. Today's snapshot is re-read every few hours so the saved day ends
 * close to that day's final ranking; a failed or empty fetch changes nothing.
 */
import { JsonStore } from './store';
import { log, logChange } from './log';
import { dayKey, isStale, parseHfTrending, parseTrending, recordSnapshot } from '../shared/trending-core';
import { TRENDING_SOURCES } from '../shared/types';
import type { TrendingDay, TrendingRepo, TrendingSource, TrendingState } from '../shared/types';

/** How often the loop looks at whether today's list is due (also catches a new day after sleep). */
const CHECK_MS = 30 * 60_000;
/** Minimum gap between automatic attempts, so a failing fetch is not retried on every tab open. */
const RETRY_GAP_MS = 5 * 60_000;
const TIMEOUT_MS = 20_000;

interface SourceConfig {
  /** Name the site goes by in messages. */
  site: string;
  host: string;
  url: string;
  accept: string;
  storeName: string;
  logScope: string;
  parse: (body: string) => TrendingRepo[];
}

const CONFIG: Record<TrendingSource, SourceConfig> = {
  github: {
    site: 'GitHub',
    host: 'github.com',
    url: 'https://github.com/trending?since=daily',
    accept: 'text/html',
    storeName: 'nudge-trending',
    logScope: 'trending',
    parse: parseTrending,
  },
  huggingface: {
    site: 'Hugging Face',
    host: 'huggingface.co',
    url: 'https://huggingface.co/api/trending?type=model&limit=10',
    accept: 'application/json',
    storeName: 'nudge-hf-trending',
    logScope: 'hf-trending',
    parse: (body) => {
      try {
        return parseHfTrending(JSON.parse(body));
      } catch {
        return []; // not JSON — reported as "no models" below
      }
    },
  },
};

interface Runtime {
  store: JsonStore<{ days?: TrendingDay[] }> | null;
  error: string | null;
  checkedAt: number | null;
  inFlight: Promise<TrendingState> | null;
}

const runtime: Record<TrendingSource, Runtime> = {
  github: { store: null, error: null, checkedAt: null, inFlight: null },
  huggingface: { store: null, error: null, checkedAt: null, inFlight: null },
};

function storeOf(source: TrendingSource): JsonStore<{ days?: TrendingDay[] }> {
  const rt = runtime[source];
  if (rt.store === null) rt.store = new JsonStore<{ days?: TrendingDay[] }>(CONFIG[source].storeName);
  return rt.store;
}

function asSource(value: unknown): TrendingSource {
  return value === 'huggingface' ? 'huggingface' : 'github';
}

type Listener = (source: TrendingSource, state: TrendingState) => void;
let listener: Listener | null = null;
export function onTrending(fn: Listener): void {
  listener = fn;
}

function getDays(source: TrendingSource): TrendingDay[] {
  const days = storeOf(source).get('days');
  return Array.isArray(days) ? days : [];
}

export function getTrending(source: TrendingSource): TrendingState {
  const src = asSource(source);
  return { days: getDays(src), error: runtime[src].error, checkedAt: runtime[src].checkedAt };
}

async function fetchOnce(source: TrendingSource): Promise<TrendingState> {
  const cfg = CONFIG[source];
  const rt = runtime[source];
  const now = Date.now();
  rt.checkedAt = now;
  try {
    const res = await fetch(cfg.url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) Nudge', Accept: cfg.accept },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${cfg.site} answered ${res.status}`);
    const repos = cfg.parse(await res.text());
    if (repos.length === 0) throw new Error(`${cfg.site} returned a trending list with nothing in it`);
    storeOf(source).set('days', recordSnapshot(getDays(source), dayKey(now), repos, now));
    rt.error = null;
    logChange(cfg.logScope, `ok — ${repos.length} saved for ${dayKey(now)}`);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    rt.error = /timeout|aborted/i.test(reason)
      ? `${cfg.site} did not answer in time`
      : /fetch failed|ENOTFOUND|ECONN|network/i.test(reason)
        ? `could not reach ${cfg.host} — check the connection`
        : reason;
    log(cfg.logScope, `failed — ${reason}`);
  }
  const state = getTrending(source);
  listener?.(source, state);
  return state;
}

/**
 * Refresh today's list for one source. Without `force` it only fetches when
 * today's snapshot is missing or due, and not more often than RETRY_GAP_MS.
 */
export function refreshTrending(source: TrendingSource, force = false): Promise<TrendingState> {
  const src = asSource(source);
  const rt = runtime[src];
  if (rt.inFlight !== null) return rt.inFlight;
  const now = Date.now();
  if (!force) {
    const tooSoon = rt.checkedAt !== null && now - rt.checkedAt < RETRY_GAP_MS;
    if (tooSoon || !isStale(getDays(src), now)) return Promise.resolve(getTrending(src));
  }
  rt.inFlight = fetchOnce(src).finally(() => {
    rt.inFlight = null;
  });
  return rt.inFlight;
}

let timer: NodeJS.Timeout | null = null;

export function startTrendingLoop(): void {
  if (timer !== null) clearInterval(timer);
  const all = () => {
    for (const source of TRENDING_SOURCES) void refreshTrending(source);
  };
  all();
  timer = setInterval(all, CHECK_MS);
}
