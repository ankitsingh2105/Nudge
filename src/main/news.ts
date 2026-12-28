/**
 * The daily AI-news briefing: collect from free public sources (Hacker News,
 * Reddit, GitHub, Google News, a few RSS feeds — no account, no key), merge
 * the same story seen in several places, rank, and keep one briefing per day.
 *
 * Ranking is by popularity unless the user saved an AI key for smart search;
 * then ONE call asks that provider to pick and summarise the best stories. If
 * that call fails the briefing still appears, sorted by popularity, with a note.
 *
 * Each source is fetched on its own: one that fails records its error and the
 * rest still make a briefing. A build where everything failed saves nothing.
 */
import { app } from 'electron';
import { JsonStore } from './store';
import { log, logChange } from './log';
import { getSettings } from './settings';
import { aiStatus, completeText } from './ai';
import { DEMO, demoNews } from './demo';
import { dayKey } from '../shared/trending-core';
import { parseSlots, reminderDue } from '../shared/widget-says';
import {
  AI_CANDIDATES,
  NEWS_TOP_N,
  RANK_SYSTEM,
  applyAiPicks,
  briefingMissing,
  buildRankPrompt,
  mergeNews,
  newsSlots,
  parseGithubSearch,
  parseGoogleNews,
  parseHnAlgolia,
  parseRankAnswer,
  parseRedditFeed,
  parseRedditJson,
  parseRssSource,
  rankByPopularity,
  recordBriefing,
  type RawNews,
} from '../shared/news-core';
import { NEWS_SOURCES } from '../shared/types';
import type { NewsBriefing, NewsSource, NewsState } from '../shared/types';

const TIMEOUT_MS = 20_000;
/** Minimum gap between automatic builds, so a failing build is not retried on every tab open. */
const RETRY_GAP_MS = 5 * 60_000;
/** How often the loop checks whether today's briefing is missing (also catches a new day after sleep). */
const CHECK_MS = 30 * 60_000;
/** A Mac asleep at the scheduled time still rings if it wakes within this long. */
const GRACE_MS = 30 * 60_000;
const UA = 'Mozilla/5.0 (Macintosh) Nudge';
/** Reddit turns away anything that does not look like a browser. */
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const HN_MIN_POINTS = 20;
const SUBREDDITS = ['LocalLLaMA', 'MachineLearning', 'OpenAI', 'singularity'];
const GITHUB_TOPICS = ['llm', 'ai-agents'];
const GOOGLE_NEWS_QUERY = '(OpenAI OR Anthropic OR "Google DeepMind" OR LLM OR "artificial intelligence") when:1d';

/** Curated feeds, each checked live when chosen. `onlyAi` filters general feeds to AI headlines. */
const FEEDS: { label: string; url: string; onlyAi?: boolean }[] = [
  { label: 'Hugging Face', url: 'https://huggingface.co/blog/feed.xml' },
  { label: 'OpenAI', url: 'https://openai.com/news/rss.xml' },
  { label: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml' },
  { label: 'TechCrunch', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  { label: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml' },
  { label: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', onlyAi: true },
];

/** Who ranked a briefing, as the status line names them. */
const PROVIDER_NAME = { anthropic: 'Claude', gemini: 'Gemini', openai: 'OpenAI' } as const;

interface Persisted extends Record<string, unknown> {
  briefings?: NewsBriefing[];
  /** The last scheduled slot that fired, so quitting and reopening never rings twice. */
  fired?: string;
}

let store: JsonStore<Persisted> | null = null;
const getStore = () => (store ??= new JsonStore<Persisted>('nudge-news'));

const runtime: { error: string | null; checkedAt: number | null; building: boolean; inFlight: Promise<NewsState> | null } = {
  error: null,
  checkedAt: null,
  building: false,
  inFlight: null,
};

type Listener = (state: NewsState) => void;
let listener: Listener | null = null;
export function onNews(fn: Listener): void {
  listener = fn;
}

function getBriefings(): NewsBriefing[] {
  const list = getStore().get('briefings');
  return Array.isArray(list) ? list : [];
}

export function getNews(): NewsState {
  if (DEMO) return { briefings: [demoNews()], building: false, error: null, checkedAt: Date.now() };
  return { briefings: getBriefings(), building: runtime.building, error: runtime.error, checkedAt: runtime.checkedAt };
}

/* ------------------------------------------------------------ fetching ---- */

class SourceError extends Error {}

async function get(url: string, accept: string, ua = UA): Promise<Response> {
  return fetch(url, { headers: { 'User-Agent': ua, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

/** Largest body read from any source. Real answers are well under 1 MB; this stops a runaway one. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/**
 * A response body as text, read in chunks and abandoned past MAX_BODY_BYTES —
 * so a huge or endless answer neither fills memory nor reaches the parsers,
 * which run on the main process.
 */
async function readText(res: Response, site: string): Promise<string> {
  const tooBig = () => new SourceError(`${site} sent too much data`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    void res.body?.cancel().catch(() => undefined);
    throw tooBig();
  }
  if (res.body === null) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(res: Response, site: string): Promise<unknown> {
  return JSON.parse(await readText(res, site)) as unknown;
}

/** A failure as one short line for the panel. */
function friendly(err: unknown, site: string, host: string): string {
  const reason = err instanceof Error ? err.message : String(err);
  if (err instanceof SourceError) return reason;
  if (/timeout|aborted/i.test(reason)) return `${site} did not answer in time`;
  if (/fetch failed|ENOTFOUND|ECONN|network/i.test(reason)) return `could not reach ${host} — check the connection`;
  return reason;
}

async function fetchHackerNews(now: number): Promise<RawNews[]> {
  const since = Math.floor(now / 1000) - 24 * 3600;
  const url = `https://hn.algolia.com/api/v1/search?tags=story&numericFilters=${encodeURIComponent(`created_at_i>${since},points>${HN_MIN_POINTS}`)}&hitsPerPage=200`;
  const res = await get(url, 'application/json');
  if (!res.ok) throw new SourceError(`Hacker News answered ${res.status}`);
  return parseHnAlgolia(await readJson(res, 'Hacker News'));
}

/** One subreddit: the JSON listing, or its RSS when the JSON is turned away (403/429, a login page, not JSON). */
async function fetchSubreddit(sub: string): Promise<RawNews[]> {
  try {
    const res = await get(`https://www.reddit.com/r/${sub}/top.json?t=day&limit=15`, 'application/json', BROWSER_UA);
    const type = res.headers.get('content-type') ?? '';
    if (res.ok && !/\/login/.test(res.url) && type.includes('json')) return parseRedditJson(await readJson(res, 'Reddit'), sub);
  } catch {
    // fall through to the feed
  }
  const res = await get(`https://www.reddit.com/r/${sub}/top/.rss?t=day`, 'application/atom+xml, application/xml', BROWSER_UA);
  if (res.status === 429) throw new SourceError('Reddit is limiting requests — try again later');
  if (!res.ok || /\/login/.test(res.url)) throw new SourceError(`Reddit turned the request away (${res.status})`);
  return parseRedditFeed(await readText(res, 'Reddit'), sub);
}

/** Every subreddit; some failing is a note (like the feeds), all failing is an error. */
async function fetchReddit(): Promise<{ items: RawNews[]; failed: string[] }> {
  // One at a time: Reddit is quick to rate-limit several requests at once.
  const items: RawNews[] = [];
  const failed: string[] = [];
  let firstError: unknown = null;
  for (const sub of SUBREDDITS) {
    try {
      items.push(...(await fetchSubreddit(sub)));
    } catch (err) {
      firstError ??= err;
      failed.push(`r/${sub}`);
    }
  }
  if (failed.length === SUBREDDITS.length) throw firstError;
  return { items, failed };
}

async function fetchGithub(now: number): Promise<RawNews[]> {
  const since = dayKey(now - 7 * 86_400_000);
  const seen = new Set<string>();
  const out: RawNews[] = [];
  // Each topic on its own: hitting the search limit on the second keeps the first one's repos.
  let firstError: unknown = null;
  let failures = 0;
  for (const topic of GITHUB_TOPICS) {
    try {
      const q = `topic:${topic} created:>${since}`;
      const res = await get(
        `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=8`,
        'application/vnd.github+json',
      );
      if (res.status === 403 || res.status === 429) throw new SourceError('GitHub search limit reached — try again in a few minutes');
      if (!res.ok) throw new SourceError(`GitHub answered ${res.status}`);
      for (const repo of parseGithubSearch(await readJson(res, 'GitHub'))) {
        if (seen.has(repo.url.toLowerCase())) continue;
        seen.add(repo.url.toLowerCase());
        out.push(repo);
      }
    } catch (err) {
      firstError ??= err;
      failures += 1;
    }
  }
  if (failures === GITHUB_TOPICS.length) throw firstError;
  return out;
}

async function fetchGoogleNews(): Promise<RawNews[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(GOOGLE_NEWS_QUERY)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await get(url, 'application/rss+xml, application/xml');
  if (!res.ok) throw new SourceError(`Google News answered ${res.status}`);
  return parseGoogleNews(await readText(res, 'Google News'));
}

/** All curated feeds at once. Some failing is a note; all failing is an error. */
async function fetchFeeds(now: number): Promise<{ items: RawNews[]; failed: string[] }> {
  const results = await Promise.allSettled(
    FEEDS.map(async (f) => {
      const res = await get(f.url, 'application/rss+xml, application/atom+xml, application/xml, text/xml');
      if (!res.ok) throw new Error(`${res.status}`);
      return parseRssSource(await readText(res, f.label), f.label, now, f.onlyAi === true);
    }),
  );
  const items: RawNews[] = [];
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') items.push(...r.value);
    else failed.push(FEEDS[i].label);
  });
  if (failed.length === FEEDS.length) throw new SourceError('none of the news feeds answered');
  return { items, failed };
}

const SITE: Record<NewsSource, { site: string; host: string }> = {
  hackernews: { site: 'Hacker News', host: 'hn.algolia.com' },
  reddit: { site: 'Reddit', host: 'reddit.com' },
  github: { site: 'GitHub', host: 'api.github.com' },
  googlenews: { site: 'Google News', host: 'news.google.com' },
  rss: { site: 'the news feeds', host: 'the news feeds' },
};

/** Every enabled source at once; each one's failure is its own line. */
async function collect(now: number, enabled: NewsSource[]): Promise<{ raws: RawNews[]; errors: NewsBriefing['sourceErrors'] }> {
  const run = async (source: NewsSource): Promise<{ items: RawNews[]; note?: string }> => {
    switch (source) {
      case 'hackernews':
        return { items: await fetchHackerNews(now) };
      case 'reddit': {
        const { items, failed } = await fetchReddit();
        return { items, note: failed.length > 0 ? `could not read ${failed.join(', ')}` : undefined };
      }
      case 'github':
        return { items: await fetchGithub(now) };
      case 'googlenews':
        return { items: await fetchGoogleNews() };
      case 'rss': {
        const { items, failed } = await fetchFeeds(now);
        return { items, note: failed.length > 0 ? `could not read ${failed.join(', ')}` : undefined };
      }
    }
  };
  const results = await Promise.allSettled(enabled.map(run));
  const raws: RawNews[] = [];
  const errors: NewsBriefing['sourceErrors'] = [];
  results.forEach((r, i) => {
    const source = enabled[i];
    if (r.status === 'fulfilled') {
      raws.push(...r.value.items);
      if (r.value.note !== undefined) errors.push({ source, error: r.value.note });
      log('news', `${source}: ${r.value.items.length} items`);
    } else {
      const error = friendly(r.reason, SITE[source].site, SITE[source].host);
      errors.push({ source, error });
      log('news', `${source} failed — ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
    }
  });
  return { raws, errors };
}

/** Ask the user's AI provider to pick and summarise. Never throws: a failure becomes the note. */
async function aiRank(
  ranked: ReturnType<typeof rankByPopularity>,
  now: number,
): Promise<{ items: typeof ranked; rankedBy: string | null; aiNote: string | null }> {
  const status = aiStatus();
  const top = ranked.slice(0, NEWS_TOP_N);
  if (!status.hasKey) return { items: top, rankedBy: null, aiNote: null };
  const { prompt, ids } = buildRankPrompt(ranked, now);
  const answer = await completeText(RANK_SYSTEM, prompt, { maxOutput: 8000, maxOutputUnlimited: 16_000, what: 'news ranking' });
  const fail = (why: string) => ({ items: top, rankedBy: null, aiNote: `AI ranking failed: ${why} — sorted by popularity` });
  if (!answer.ok) return fail(answer.error);
  const parsed = parseRankAnswer(answer.text, ids);
  if (!parsed.ok) {
    log('news', `AI ranking unreadable — ${parsed.error}`);
    return fail(parsed.error);
  }
  return { items: applyAiPicks(ranked, parsed.picks), rankedBy: PROVIDER_NAME[status.provider], aiNote: null };
}

async function build(): Promise<void> {
  const now = Date.now();
  runtime.checkedAt = now;
  runtime.building = true;
  // Everything inside the try, so a build never rejects: callers (the schedule, IPC) only read the state.
  try {
    listener?.(getNews()); // the tab shows it is collecting
    const sources = getSettings().newsSources;
    const enabled = NEWS_SOURCES.filter((s) => sources[s]);
    if (enabled.length === 0) throw new SourceError('every news source is turned off in settings');
    const { raws, errors } = await collect(now, enabled);
    const ranked = rankByPopularity(mergeNews(raws), now, AI_CANDIDATES);
    if (ranked.length === 0) {
      // Nothing is saved, so the per-source reasons travel in the one error line.
      throw new SourceError(
        errors.length > 0 ? `no AI stories came back — ${errors.map((e) => e.error).join('; ')}` : 'the sources had no AI stories today',
      );
    }
    const { items, rankedBy, aiNote } = await aiRank(ranked, now);
    const briefing: NewsBriefing = {
      day: dayKey(now),
      builtAt: Date.now(),
      items,
      ranking: rankedBy === null ? 'popularity' : 'ai',
      rankedBy,
      aiNote,
      sourceErrors: errors,
    };
    getStore().set('briefings', recordBriefing(getBriefings(), briefing));
    runtime.error = null;
    logChange('news', `ok — ${items.length} stories for ${briefing.day} (${briefing.ranking})`);
  } catch (err) {
    runtime.error = friendly(err, 'the news sources', 'the news sources');
    log('news', `build failed — ${runtime.error}`);
  }
}

/**
 * Build today's briefing. Without `force` it only builds when today's is
 * missing, and not more often than RETRY_GAP_MS. A build already running is
 * shared, never started twice.
 */
export function refreshNews(force = false): Promise<NewsState> {
  if (DEMO) return Promise.resolve(getNews()); // no network in demo mode
  if (runtime.inFlight !== null) return runtime.inFlight;
  const now = Date.now();
  if (!force) {
    const tooSoon = runtime.checkedAt !== null && now - runtime.checkedAt < RETRY_GAP_MS;
    if (tooSoon || !briefingMissing(getBriefings(), now)) return Promise.resolve(getNews());
  }
  runtime.inFlight = build()
    .finally(() => {
      runtime.building = false;
      runtime.inFlight = null;
      try {
        listener?.(getNews());
      } catch (err) {
        log('news', `could not tell the panel — ${err instanceof Error ? err.message : String(err)}`);
      }
    })
    .then(() => getNews());
  return runtime.inFlight;
}

/* ------------------------------------------------------------ schedule ---- */

function slots(): number[] {
  // Development only: other times, so the schedule can be tried without waiting.
  const override = app.isPackaged ? [] : parseSlots(process.env.PULSE_NEWS_AT ?? '');
  return override.length > 0 ? override : newsSlots(getSettings().newsTimes);
}

let readyListener: (() => void) | null = null;
/** Called once a scheduled build has finished and the alarm is on. */
export function onNewsReady(fn: () => void): void {
  readyListener = fn;
}

/** How long to wait before trying a failed scheduled build again (e.g. Wi-Fi not back after wake). */
const SLOT_RETRY_MS = 2 * 60_000;

/**
 * A scheduled slot whose build has not produced a briefing yet. In memory only:
 * the slot's `fired` key is already saved, so a restart never rings it twice,
 * but while the app runs a failed build is retried until the grace runs out.
 */
let pendingSlot: { key: string; until: number; nextTry: number; running: boolean } | null = null;

function scheduledBuild(): void {
  const slot = pendingSlot;
  if (slot === null) return;
  slot.running = true;
  const started = Date.now();
  refreshNews(true)
    .then((state) => {
      // Ring only for a briefing this build made: "ready" must not mean "the one from this morning".
      const fresh = state.briefings.some((b) => b.day === dayKey(started) && b.builtAt >= started);
      if (fresh) {
        if (pendingSlot === slot) pendingSlot = null;
        if (getSettings().newsAlarm) readyListener?.();
        return;
      }
      if (Date.now() + SLOT_RETRY_MS >= slot.until) {
        log('news', `scheduled build ${slot.key} gave up — no briefing within the grace`);
        if (pendingSlot === slot) pendingSlot = null;
      } else {
        slot.nextTry = Date.now() + SLOT_RETRY_MS;
      }
    })
    .catch((err) => {
      log('news', `scheduled build failed — ${err instanceof Error ? err.message : String(err)}`);
      if (pendingSlot === slot) pendingSlot = null;
    })
    .finally(() => {
      slot.running = false;
    });
}

function tick(): void {
  if (DEMO) return;
  const now = Date.now();
  const key = reminderDue(now, getStore().get('fired') ?? null, slots(), GRACE_MS);
  if (key !== null) {
    // Remembered before the build, so a slow build is never started a second time, nor after a restart.
    getStore().set('fired', key);
    log('news', `scheduled build — ${key}`);
    pendingSlot = { key, until: now + GRACE_MS, nextTry: now, running: false };
  }
  if (pendingSlot !== null && !pendingSlot.running && now >= pendingSlot.nextTry) scheduledBuild();
}

let scheduleTimer: NodeJS.Timeout | null = null;
let dailyTimer: NodeJS.Timeout | null = null;

export function startNewsLoop(): void {
  if (scheduleTimer !== null) clearInterval(scheduleTimer);
  if (dailyTimer !== null) clearInterval(dailyTimer);
  tick();
  scheduleTimer = setInterval(tick, 10_000);
  if (DEMO) return;
  const daily = () =>
    void refreshNews().catch((err) => log('news', `daily build failed — ${err instanceof Error ? err.message : String(err)}`));
  daily();
  dailyTimer = setInterval(daily, CHECK_MS);
}
