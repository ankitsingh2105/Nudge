/**
 * Smart search, the pure part: how a question is read and how stored messages
 * are ranked against it. The embedding model and the files on disk live in
 * src/main/history.ts; everything here is plain data so it can be tested.
 *
 * "what did Maya say about the 1:1s" is read as
 *   people:  every author whose name contains "maya"
 *   meaning: "the one-on-one meeting" — compared by embedding, so a message that
 *            says "schedule your 1 on 1s" matches without sharing a word.
 */
import type { Notification } from './types';

/** One stored message. Same shape as a feed item so the panel can show it as one. */
export type HistItem = Notification;

/** A search hit: the item, how well it matched, and why (for the UI). */
export interface SearchHit {
  item: HistItem;
  score: number;
}

export interface SearchResult {
  hits: SearchHit[];
  /** The people the question was narrowed to, as written in the history. */
  people: string[];
  /** What was matched by meaning once names and filler were taken out ('' = none). */
  about: string;
  /** The question asked for the most recent ("last message"): hits are newest first. */
  latest: boolean;
}

/**
 * Spellings that mean the same thing but embed far apart. "1:1" and "1 on 1"
 * mostly look like the digit 1 to a small model, so "lunch at 1?" scored
 * nearly as close as "schedule your 1 on 1s". Rewriting both sides to one
 * phrase fixes that.
 */
const SAME_MEANING: Array<[RegExp, string]> = [
  [/\b(?:1\s*[:\-x]\s*1|1\s*on\s*1|one[\s-]*on[\s-]*one|o3)s?\b/gi, 'one-on-one meeting'],
  [/\bstand[\s-]?ups?\b/gi, 'standup meeting'],
  [/\bprs?\b/gi, 'pull request'],
  [/\beod\b/gi, 'end of day'],
  [/\bwfh\b/gi, 'work from home'],
  [/\bpto\b/gi, 'leave day off'],
];

/** What actually gets embedded: the same text with look-alike spellings unified. */
export function normalizeForEmbedding(text: string): string {
  let out = text.replace(/\s+/g, ' ').trim();
  for (const [re, phrase] of SAME_MEANING) out = out.replace(re, phrase);
  return out;
}

/** Text of a stored item as the model reads it: where it was, then what was said. */
export function embeddingText(item: HistItem): string {
  const where = item.title.startsWith('#') ? `in ${item.title}` : item.title;
  return normalizeForEmbedding(`${where}: ${item.preview}`).slice(0, 1000);
}

/** Question words that carry no meaning of their own. */
const FILLER = new Set(
  'what whats who whom which where how did does do say says said tell told about regarding re the a an any anything from by to me my i of on in for with when was were is are has have had message messages wrote write mention mentioned ask asked'.split(
    ' ',
  ),
);

/**
 * Find the people a question is about. A word matches an author when it is
 * the start of one of the author's name parts ("maya" → "Maya Chen"),
 * so first names work. Short words (≤2 letters) never count as a name.
 */
/** Words that ask for the most recent message rather than naming a topic. */
const LATEST = new Set(['last', 'latest', 'recent', 'recently', 'newest']);

export function parseQuery(query: string, authors: string[]): { people: string[]; about: string; latest: boolean } {
  const words = query.toLowerCase().replace(/[’']s\b/g, '').split(/[^\p{L}\p{N}:.-]+/u).filter(Boolean);
  const people = new Set<string>();
  const nameWords = new Set<string>();
  for (const word of words) {
    if (word.length <= 2 || FILLER.has(word)) continue;
    for (const author of authors) {
      const parts = author.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      if (parts.some((p) => p.length >= 3 && (p === word || `${p}s` === word || (word.length >= 4 && p.startsWith(word))))) {
        people.add(author);
        nameWords.add(word);
      }
    }
  }
  const about = words.filter((w) => !nameWords.has(w) && !FILLER.has(w) && !LATEST.has(w)).join(' ');
  return { people: [...people], about, latest: words.some((w) => LATEST.has(w)) };
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

/**
 * Rank stored items. Vectors are unit length, so the dot product is the cosine
 * similarity. A small bonus for literally containing a query word keeps exact
 * names of things (a ticket title, "GST") on top; a smaller one for being
 * recent breaks ties. With no meaning left in the question ("Maya"), the
 * person's messages come back newest first.
 */
export function rankHistory(
  items: HistItem[],
  vectors: (Float32Array | null)[],
  queryVector: Float32Array | null,
  people: string[],
  about: string,
  now: number,
  limit = 25,
  latest = false,
): SearchHit[] {
  const who = new Set(people);
  const tags = people.map((p) => `@${p.toLowerCase()}`);
  const terms = about.split(' ').filter((t) => t.length >= 3);
  const hits: SearchHit[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    // A person matches what they wrote AND what tags them: "what did Maya
    // say about the 1:1s" is often a message someone else sent to Maya.
    const wrote = who.has(item.author);
    // "Maya's last message" means one Maya wrote, not one that tags her.
    if (latest && who.size > 0 && !wrote) continue;
    if (who.size > 0 && !wrote) {
      const body = item.preview.toLowerCase();
      if (!tags.some((t) => body.includes(t))) continue;
    }
    const ageDays = Math.max(0, (now - item.tsMs) / 86_400_000);
    const recency = 0.03 / (1 + ageDays / 30);
    if (queryVector === null) {
      hits.push({ item, score: 1 + recency });
      continue;
    }
    const v = vectors[i];
    if (v === null || v === undefined) continue; // not embedded yet
    const text = `${item.title} ${item.preview}`.toLowerCase();
    const literal = terms.length > 0 && terms.some((t) => text.includes(t)) ? 0.08 : 0;
    hits.push({ item, score: dot(queryVector, v) + literal + recency + (wrote ? 0.04 : 0) });
  }
  hits.sort((a, b) => (queryVector === null ? b.item.tsMs - a.item.tsMs : b.score - a.score));
  // Keep what is close to the best match; a long tail of weak ones is noise.
  const top = hits[0]?.score ?? 0;
  const floor = Math.max(0.2, top * 0.6);
  const kept = hits.filter((h) => queryVector === null || h.score >= floor);
  if (latest) kept.sort((a, b) => b.item.tsMs - a.item.tsMs);
  return kept.slice(0, limit);
}

/** How far the history and the backfill have got, for the search screen. */
export interface HistoryStatus {
  count: number;
  embedded: number;
  oldestMs: number | null;
  /** The backfill step in progress, or null when idle or finished. */
  backfill: string | null;
  error: string | null;
}
