/**
 * Smart search: ask in plain words ("what did Maya say about the 1:1s").
 * A name narrows to that person; the rest is matched by meaning with MiniLM
 * on this Mac, over everything Nudge has kept — not only the 14-day feed.
 */
import { useEffect, useRef, useState } from 'react';
import type { HistoryStatus, SearchResult } from '../../shared/history-core';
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
  const [status, setStatus] = useState<HistoryStatus | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  useEffect(() => {
    input.current?.focus();
    const tick = () => void window.pulse.history.status().then(setStatus);
    tick();
    const t = window.setInterval(tick, 3000);
    return () => window.clearInterval(t);
  }, []);

  // Search as you type, a moment after the last key; only the newest answer is shown.
  useEffect(() => {
    if (query.trim() === '') {
      setResult(null);
      return;
    }
    const id = ++latest.current;
    const t = window.setTimeout(() => {
      setBusy(true);
      void window.pulse.history
        .search(query)
        .then((r) => {
          if (id === latest.current) setResult(r);
        })
        .finally(() => {
          if (id === latest.current) setBusy(false);
        });
    }, 300);
    return () => window.clearTimeout(t);
  }, [query]);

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

      {result !== null && (
        <>
          <div className="pulse-search__read">
            {busy ? 'searching…' : `${result.hits.length} found`}
            {result.people.length > 0 && <> · from or tagging {result.people.join(', ')}</>}
            {result.about !== '' && <> · about “{result.about}”</>}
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
