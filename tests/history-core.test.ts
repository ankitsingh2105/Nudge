import { describe, expect, test } from 'vitest';
import { normalizeForEmbedding, parseQuery, rankHistory, type HistItem } from '../src/shared/history-core';

const item = (id: string, author: string, preview: string, ageDays = 1): HistItem => ({
  id,
  source: 'slack',
  title: '#tech-internal',
  author,
  preview,
  tsMs: 1_000_000_000_000 - ageDays * 86_400_000,
  openUrl: '',
  reply: { kind: 'slack', channel: 'C1', threadTs: '1' },
});

describe('parseQuery', () => {
  const authors = ['Maya Chen', 'Leo Park', 'claude-bot', 'Jordan'];

  test('a first name picks the person and leaves the topic', () => {
    expect(parseQuery('what did Maya say about the 1:1s', authors)).toEqual({
      people: ['Maya Chen'],
      about: '1:1s',
      latest: false,
    });
  });

  test('a possessive and a partial name both work', () => {
    expect(parseQuery("maya's message on deploys", authors).people).toEqual(['Maya Chen']);
    expect(parseQuery('jor deploy', authors).people).toEqual([]); // a prefix needs 4+ letters
    expect(parseQuery('jord deploy', authors).people).toEqual(['Jordan']);
  });

  test("a plural possessive still finds the person, and 'last' asks for the newest", () => {
    expect(parseQuery("what was mayas' last message about", authors)).toEqual({ people: ['Maya Chen'], about: '', latest: true });
  });

  test('no name means search everyone by meaning', () => {
    expect(parseQuery('stage tests failing', authors)).toEqual({ people: [], about: 'stage tests failing', latest: false });
  });
});

test('look-alike spellings of one-on-one become one phrase', () => {
  for (const s of ['1:1', '1 on 1s', 'one-on-ones', '1-1'])
    expect(normalizeForEmbedding(`schedule your ${s}`)).toBe('schedule your one-on-one meeting');
  expect(normalizeForEmbedding('lunch at 1?')).toBe('lunch at 1?');
});

describe('rankHistory', () => {
  const items = [item('a', 'Maya Chen', 'schedule your 1 on 1s', 2), item('b', 'Leo Park', 'lunch at 1?', 1), item('c', 'Maya Chen', 'deploy is green', 5)];
  const v = (x: number, y: number) => new Float32Array([x, y]);
  const vectors = [v(1, 0), v(0.6, 0.8), v(0, 1)];
  const now = 1_000_000_000_000;

  test('closest meaning wins, within the named person only', () => {
    const hits = rankHistory(items, vectors, v(1, 0), ['Maya Chen'], 'one-on-one', now);
    expect(hits.map((h) => h.item.id)).toEqual(['a']);
  });

  test('a message that tags the person counts, not only ones they wrote', () => {
    const tagged = [...items, item('d', 'priya', '@Maya Chen @Sam schedule your 1 on 1s for monday', 1)];
    const hits = rankHistory(tagged, [...vectors, v(1, 0)], v(1, 0), ['Maya Chen'], 'one-on-one', now);
    expect(hits.map((h) => h.item.id).sort()).toEqual(['a', 'd']);
  });

  test('weak matches far below the best one are dropped', () => {
    const hits = rankHistory(items, vectors, v(1, 0), [], 'zzz', now);
    expect(hits.map((h) => h.item.id)).toEqual(['a', 'b']); // c scores ~0, well under 60% of the top
  });

  test("the latest message is one the person wrote, newest first, never one that tags them", () => {
    const tagged = [...items, item('d', 'priya', '@Maya Chen ping', 0)];
    const hits = rankHistory(tagged, [...vectors, v(1, 0)], null, ['Maya Chen'], '', now, 25, true);
    expect(hits.map((h) => h.item.id)).toEqual(['a', 'c']);
  });

  test('a name with no topic lists that person newest first', () => {
    expect(rankHistory(items, vectors, null, ['Maya Chen'], '', now).map((h) => h.item.id)).toEqual(['a', 'c']);
  });

  test('items not embedded yet are skipped, not crashed on', () => {
    expect(rankHistory(items, [null, vectors[1], null], v(1, 0), [], 'x', now).map((h) => h.item.id)).toEqual(['b']);
  });
});
