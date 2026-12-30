import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  MAX_DAYS,
  REFRESH_MS,
  GITHUB_TOP_N,
  dayKey,
  dayLabel,
  isStale,
  parseTrending,
  recordSnapshot,
} from '../src/shared/trending-core';
import type { TrendingDay, TrendingRepo } from '../src/shared/types';

/** The first six repo blocks of the real github.com/trending page, verbatim. */
const PAGE = readFileSync(join(__dirname, 'fixtures', 'github-trending.html'), 'utf8');

const repo = (rank: number, fullName = `o/r${rank}`): TrendingRepo => ({
  rank,
  fullName,
  description: '',
  language: null,
  stars: 0,
  starsToday: 0,
  url: `https://github.com/${fullName}`,
});
const day = (key: string, fetchedAt: number, repos: TrendingRepo[] = [repo(1)]): TrendingDay => ({
  day: key,
  fetchedAt,
  repos,
});

describe('parseTrending', () => {
  test('reads the repos of the real page, in page order', () => {
    const repos = parseTrending(PAGE);
    expect(repos).toHaveLength(6);
    expect(repos.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(repos.slice(0, 5).map((r) => r.fullName)).toEqual([
      'NVIDIA/NOCA',
      'google/GNM',
      'deepseek-ai/3FS',
      'google/skills',
      'sickn33/agentic-awesome-skills',
    ]);
  });

  test('keeps the top ten repos of a longer page', () => {
    const repos = parseTrending(PAGE + PAGE);
    expect(GITHUB_TOP_N).toBe(10);
    expect(repos).toHaveLength(GITHUB_TOP_N);
    expect(repos.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test('reads every field of a repo', () => {
    expect(parseTrending(PAGE)[0]).toEqual({
      rank: 1,
      fullName: 'NVIDIA/NOCA',
      description:
        'NVIDIA Open Computer Agent (NOCA): a computer-use agent and CLI for desktop, browser, and terminal workflows on isolated target machines.',
      language: 'Python',
      stars: 9941,
      starsToday: 2518,
      url: 'https://github.com/NVIDIA/NOCA',
    });
  });

  test('a repo with no description or language still parses', () => {
    const html = `
      <article class="Box-row">
        <h2 class="h3 lh-condensed"><a data-x="{&quot;a&quot;:1}" href="/acme/thing" class="Link">acme / thing</a></h2>
        <div class="f6">
          <a href="/acme/thing/stargazers" class="Link"><svg><path d="M8 .25"></path></svg>
            1,204</a>
          <span class="d-inline-block float-sm-right"><svg></svg>
            1 star today
          </span>
        </div>
      </article>`;
    expect(parseTrending(html)).toEqual([
      {
        rank: 1,
        fullName: 'acme/thing',
        description: '',
        language: null,
        stars: 1204,
        starsToday: 1,
        url: 'https://github.com/acme/thing',
      },
    ]);
  });

  test('decodes entities and drops markup inside a description', () => {
    const html = `
      <article class="Box-row">
        <h2><a href="/a/b">a / b</a></h2>
        <p class="col-9">
          OpenAI &amp; Anthropic compatible <g-emoji alias="rocket">🚀</g-emoji> it&#39;s &lt;fast&gt;
        </p>
      </article>`;
    expect(parseTrending(html)[0].description).toBe("OpenAI & Anthropic compatible 🚀 it's <fast>");
  });

  test('a page with no repo blocks gives an empty list, not a throw', () => {
    expect(parseTrending('<html><body>It looks like we don’t have any trending repositories.</body></html>')).toEqual([]);
    expect(parseTrending('')).toEqual([]);
  });

  test('a block with no repo link is skipped and the ranks stay consecutive', () => {
    const html = `
      <article class="Box-row"><h2>sponsored</h2></article>
      <article class="Box-row"><h2><a href="/a/b">a / b</a></h2></article>`;
    expect(parseTrending(html).map((r) => [r.rank, r.fullName])).toEqual([[1, 'a/b']]);
  });
});

describe('dayKey', () => {
  test('is the local calendar date', () => {
    expect(dayKey(new Date(2026, 11, 23, 0, 0, 1).getTime())).toBe('2026-12-23');
    expect(dayKey(new Date(2026, 11, 23, 23, 59, 59).getTime())).toBe('2026-12-23');
    expect(dayKey(new Date(2027, 0, 5, 9).getTime())).toBe('2027-01-05');
  });
});

describe('recordSnapshot', () => {
  const T = new Date(2026, 11, 23, 10).getTime();

  test('adds a new day at the front', () => {
    const days = recordSnapshot([day('2026-12-22', 1)], '2026-12-23', [repo(1, 'x/y')], T);
    expect(days.map((d) => d.day)).toEqual(['2026-12-23', '2026-12-22']);
    expect(days[0]).toEqual({ day: '2026-12-23', fetchedAt: T, repos: [repo(1, 'x/y')] });
  });

  test('a later fetch on the same day replaces that day only', () => {
    const before = [day('2026-12-23', 1, [repo(1, 'old/one')]), day('2026-12-22', 1, [repo(1, 'keep/me')])];
    const days = recordSnapshot(before, '2026-12-23', [repo(1, 'new/one')], T);
    expect(days).toHaveLength(2);
    expect(days[0].repos[0].fullName).toBe('new/one');
    expect(days[0].fetchedAt).toBe(T);
    expect(days[1]).toEqual(before[1]);
  });

  test('an empty fetch never wipes a day that already has repos', () => {
    const before = [day('2026-12-23', 1, [repo(1, 'old/one')])];
    expect(recordSnapshot(before, '2026-12-23', [], T)).toEqual(before);
    expect(recordSnapshot([], '2026-12-23', [], T)).toEqual([]);
  });

  test('keeps the newest MAX_DAYS days', () => {
    const many: TrendingDay[] = [];
    for (let i = 0; i < MAX_DAYS + 10; i += 1) many.push(day(dayKey(new Date(2026, 0, 1 + i).getTime()), i));
    const days = recordSnapshot(many, '2027-06-01', [repo(1)], T);
    expect(days).toHaveLength(MAX_DAYS);
    expect(days[0].day).toBe('2027-06-01');
    expect(days.every((d, i) => i === 0 || d.day < days[i - 1].day)).toBe(true);
  });
});

describe('isStale', () => {
  const now = new Date(2026, 11, 23, 15).getTime();

  test('nothing stored is stale', () => {
    expect(isStale([], now)).toBe(true);
  });
  test('only an older day stored is stale — today has no snapshot yet', () => {
    expect(isStale([day('2026-12-22', now - 1000)], now)).toBe(true);
  });
  test('a recent snapshot of today is fresh', () => {
    expect(isStale([day('2026-12-23', now - REFRESH_MS + 1000)], now)).toBe(false);
  });
  test('a snapshot of today older than the refresh gap is stale', () => {
    expect(isStale([day('2026-12-23', now - REFRESH_MS - 1000)], now)).toBe(true);
  });
});

describe('dayLabel', () => {
  const now = new Date(2026, 11, 23, 15).getTime();
  test('names today and yesterday, and dates the rest', () => {
    expect(dayLabel('2026-12-23', now)).toBe('today');
    expect(dayLabel('2026-12-22', now)).toBe('yesterday');
    expect(dayLabel('2026-12-21', now)).toBe('Mon 21 Dec');
    expect(dayLabel('2026-11-30', now)).toBe('Mon 30 Nov');
  });
  test('yesterday is right across a month boundary', () => {
    expect(dayLabel('2026-12-31', new Date(2027, 0, 1, 8).getTime())).toBe('yesterday');
  });
});

describe('parseHfTrending', () => {
  // The shape of huggingface.co/api/trending?type=model, trimmed to the fields that matter.
  const entry = (id: string, likes: number, downloads: number, task?: string) => ({
    repoType: 'model',
    repoData: { author: id.split('/')[0], id, likes, downloads, pipeline_tag: task, private: false, gated: false },
  });

  test('maps a trending model: likes, downloads, task and its page', async () => {
    const { parseHfTrending } = await import('../src/shared/trending-core');
    const repos = parseHfTrending({ recentlyTrending: [entry('acme/big-model', 2500, 34632, 'text-generation')] });
    expect(repos).toEqual([
      {
        rank: 1,
        fullName: 'acme/big-model',
        description: '',
        language: 'text-generation',
        stars: 2500,
        starsToday: 0,
        url: 'https://huggingface.co/acme/big-model',
        downloads: 34632,
      },
    ]);
  });

  test('keeps the first five in order, and a model with no task has none', async () => {
    const { parseHfTrending } = await import('../src/shared/trending-core');
    const list = Array.from({ length: 8 }, (_, i) => entry(`o/m${i + 1}`, 10 - i, 100));
    const repos = parseHfTrending({ recentlyTrending: list });
    expect(repos.map((r) => [r.rank, r.fullName])).toEqual([
      [1, 'o/m1'],
      [2, 'o/m2'],
      [3, 'o/m3'],
      [4, 'o/m4'],
      [5, 'o/m5'],
    ]);
    expect(repos[0].language).toBeNull();
  });

  test('an entry with no id is skipped; an answer of another shape gives nothing', async () => {
    const { parseHfTrending } = await import('../src/shared/trending-core');
    expect(parseHfTrending({ recentlyTrending: [{ repoType: 'model', repoData: {} }, entry('o/ok', 1, 1)] }).map((r) => r.fullName)).toEqual(['o/ok']);
    expect(parseHfTrending({ error: 'rate limited' })).toEqual([]);
    expect(parseHfTrending(null)).toEqual([]);
    expect(parseHfTrending('<html>')).toEqual([]);
  });
});
