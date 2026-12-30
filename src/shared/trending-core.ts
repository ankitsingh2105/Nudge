/**
 * GitHub trending, the pure part: reading the repo list out of the trending
 * page, and keeping one snapshot per calendar day.
 *
 * GitHub has no API for trending and publishes no history, so the page itself
 * is the only source and "what was trending on the 21st" exists only if Pulse
 * saved it on the 21st. That is what the per-day snapshots are for.
 */
import type { TrendingDay, TrendingRepo } from './types';

/** How many GitHub repos a day keeps. */
export const GITHUB_TOP_N = 10;
/** How many Hugging Face models a day keeps. */
export const HF_TOP_N = 5;
/** Days of history kept on disk (about four months). */
export const MAX_DAYS = 120;
/** Today's list is re-read this often, so the saved day ends close to the final ranking. */
export const REFRESH_MS = 3 * 60 * 60_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] !== '#') return ENTITIES[body.toLowerCase()] ?? whole;
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Visible text of an HTML fragment: tags out, entities decoded, whitespace collapsed. */
function textOf(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function toCount(text: string | undefined): number {
  const digits = (text ?? '').replace(/[^\d]/g, '');
  return digits === '' ? 0 : parseInt(digits, 10);
}

/**
 * The first GITHUB_TOP_N repos on a github.com/trending page, in page order. Each repo
 * is an `<article>` whose `<h2>` links to `/owner/name`; a block without that
 * link is skipped. An unrecognised page gives an empty list.
 */
export function parseTrending(html: string): TrendingRepo[] {
  const repos: TrendingRepo[] = [];
  for (const chunk of html.split(/<article\b/i).slice(1)) {
    if (repos.length === GITHUB_TOP_N) break;
    const end = chunk.search(/<\/article>/i);
    const block = end === -1 ? chunk : chunk.slice(0, end);

    const link = /<h2\b[^>]*>[\s\S]*?<a\b[^>]*?\bhref="\/([^"/?#]+)\/([^"/?#]+)"/i.exec(block);
    if (link === null) continue;
    const fullName = `${link[1]}/${link[2]}`;

    const description = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    const language = /itemprop="programmingLanguage"[^>]*>([^<]+)</i.exec(block);
    const escaped = fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stars = new RegExp(`href="/${escaped}/stargazers"[^>]*>([\\s\\S]*?)</a>`, 'i').exec(block);
    const today = /([\d,]+)\s+stars?\s+today/i.exec(block);

    repos.push({
      rank: repos.length + 1,
      fullName,
      description: description === null ? '' : textOf(description[1]),
      language: language === null ? null : decodeEntities(language[1]).trim() || null,
      stars: stars === null ? 0 : toCount(textOf(stars[1])),
      starsToday: toCount(today?.[1]),
      url: `https://github.com/${fullName}`,
    });
  }
  return repos;
}

/**
 * The first HF_TOP_N entries of Hugging Face's trending answer
 * (`/api/trending?type=model`): `{ recentlyTrending: [{ repoType, repoData }] }`.
 * A model has no stars or language, so likes fill `stars` and the task it does
 * (e.g. `text-generation`) fills `language`. An unrecognised answer gives an
 * empty list.
 */
export function parseHfTrending(body: unknown): TrendingRepo[] {
  const list = (body as { recentlyTrending?: unknown } | null)?.recentlyTrending;
  if (!Array.isArray(list)) return [];
  const repos: TrendingRepo[] = [];
  for (const entry of list) {
    if (repos.length === HF_TOP_N) break;
    const data = (entry as { repoData?: Record<string, unknown> } | null)?.repoData;
    const id = typeof data?.id === 'string' ? data.id.trim() : '';
    if (data === undefined || id === '') continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const task = typeof data.pipeline_tag === 'string' && data.pipeline_tag !== '' ? data.pipeline_tag : null;
    repos.push({
      rank: repos.length + 1,
      fullName: id,
      description: '',
      language: task,
      stars: num(data.likes),
      starsToday: 0,
      url: `https://huggingface.co/${id}`,
      downloads: num(data.downloads),
    });
  }
  return repos;
}

/** The local calendar date of a moment, as `YYYY-MM-DD`. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Store `repos` as the snapshot for `day`, replacing an earlier snapshot of the
 * same day. Days stay newest-first and capped at MAX_DAYS. An empty list is
 * ignored: a bad fetch must never erase a day that was already recorded.
 */
export function recordSnapshot(
  days: TrendingDay[],
  day: string,
  repos: TrendingRepo[],
  fetchedAt: number,
): TrendingDay[] {
  if (repos.length === 0) return days;
  const next = [...days.filter((d) => d.day !== day), { day, fetchedAt, repos }];
  next.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return next.slice(0, MAX_DAYS);
}

/** Whether today's list is missing or due a refresh. */
export function isStale(days: TrendingDay[], now: number): boolean {
  const today = days.find((d) => d.day === dayKey(now));
  return today === undefined || now - today.fetchedAt >= REFRESH_MS;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A day key as the toggle shows it: `today`, `yesterday`, or `Mon 21 Dec`. */
export function dayLabel(day: string, now: number): string {
  if (day === dayKey(now)) return 'today';
  const n = new Date(now);
  if (day === dayKey(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).getTime())) return 'yesterday';
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}
