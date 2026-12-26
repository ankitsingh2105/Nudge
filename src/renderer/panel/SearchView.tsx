/**
 * Smart search: ask in plain words ("what did Maya say about the 1:1s").
 * A name narrows to that person; the rest is matched by meaning with MiniLM
 * on this Mac, over everything Nudge has kept — not only the 14-day feed.
 */
import { useEffect, useRef, useState } from 'react';
import type { HistoryStatus, SearchResult } from '../../shared/history-core';
import type { AnswerResult } from '../../shared/answer-core';
import { NotifItem } from './NotifItem';

const EXAMPLES = ['what did Maya say about the 1:1s', 'stage tests failing', 'invoice GST'];

function statusLine(s: HistoryStatus | null): string {
  if (s === null) return '';
  const since = s.oldestMs !== null ? ` · back to ${new Date(s.oldestMs).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : '';
  const pending = s.count - s.embedded;
  const parts = [`${s.count.toLocaleString()} messages kept${since}`];
  if (s.backfill !== null) parts.push(`collecting history: ${s.backfill}`);
  if (pending > 0) parts.push(`indexing ${pending.toLocaleString()}…`);
  if (s.error !== null) parts.push(`search model problem: ${s.error}`);
  return parts.join(' · ');
}

export function SearchView() {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiOn, setAiOn] = useState(false);
  const [answer, setAnswer] = useState<AnswerResult | 'writing' | null>(null);
  const [status, setStatus] = useState<HistoryStatus | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  useEffect(() => {
    input.current?.focus();
    void window.pulse.ai.status().then((s) => setAiOn(s.hasKey));
    const tick = () => void window.pulse.history.status().then(setStatus);
    tick();
    const t = window.setInterval(tick, 3000);
    return () => window.clearInterval(t);
  }, []);

  const q = query.trim(); // a trailing space is not a new question
  // Search as you type, a moment after the last key; only the newest answer is shown.
  useEffect(() => {
    // Every change, including clearing the box, outdates whatever is still in flight.
    const id = ++latest.current;
    setAnswer(null);
    if (q === '') {
      setResult(null);
      setBusy(false);
      return;
    }
    const t = window.setTimeout(() => {
      setBusy(true);
      void window.pulse.history
        .search(q)
        .then((r) => {
          if (id === latest.current) setResult(r);
        })
        .catch(() => {
          if (id === latest.current) setResult({ hits: [], people: [], about: '', latest: false });
        })
        .finally(() => {
          if (id === latest.current) setBusy(false);
        });
    }, 300);
    // The written answer costs an API call, so it waits until typing has clearly stopped.
    const a = aiOn
      ? window.setTimeout(() => {
          setAnswer('writing');
          void window.pulse.history
            .answer(q)
            .catch((): AnswerResult => ({ ok: false, error: 'search is not ready yet' }))
            .then((r) => {
              if (id === latest.current) setAnswer(r);
            });
        }, 1200)
      : undefined;
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(a);
    };
  }, [q, aiOn]);

  return (
    <div className="pulse-search">
      <input
        ref={input}
        className="pulse-search__input"
        type="search"
        placeholder="ask anything — what did Maya say about the 1:1s"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setQuery('');
        }}
      />
      <div className="pulse-search__status">{statusLine(status)}</div>

      {result === null && (
        <div className="pulse-search__examples">
          <div className="pulse-settings__group">try</div>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="pulse-ilnk" onClick={() => setQuery(ex)}>
              {ex}
            </button>
          ))}
        </div>
      )}

      {result !== null && answer !== null && (
        <div className={`pulse-search__answer ${answer !== 'writing' && !answer.ok ? 'is-error' : ''}`}>
          {answer === 'writing' ? 'writing an answer…' : answer.ok ? answer.text : `could not write an answer: ${answer.error}`}
        </div>
      )}
      {result !== null && !aiOn && (
        <div className="pulse-search__status">want a written answer here? add an API key in settings → ai answers</div>
      )}

      {result !== null && (
        <>
          <div className="pulse-search__read">
            {busy ? 'searching…' : `${result.hits.length} found`}
            {result.people.length > 0 && <> · {result.latest ? 'from' : 'from or tagging'} {result.people.join(', ')}</>}
            {result.about !== '' && <> · about “{result.about}”</>}
            {result.latest && <> · newest first</>}
          </div>
          {result.hits.map(({ item }) => (
            <div key={item.id} className="pulse-search__hit">
              <div className="pulse-search__date">
                {new Date(item.tsMs).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
              </div>
              <NotifItem item={item} />
            </div>
          ))}
          {!busy && result.hits.length === 0 && <div className="pulse-search__read">nothing matched — try other words</div>}
        </>
      )}
    </div>
  );
}
