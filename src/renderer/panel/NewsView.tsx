/**
 * AI news: the day's top stories, collected from free public sources and
 * merged, ranked by the user's own AI key when one is saved (with a one-line
 * "why it matters"), otherwise by popularity. A toggle per saved day.
 *
 * Every string here is plain text from a feed or the AI — rendered as text,
 * never as HTML. Links open in the real browser.
 */
import { useEffect, useState } from 'react';
import type { NewsBriefing, NewsMention, NewsSource, NewsState } from '../../shared/types';
import { dayLabel } from '../../shared/trending-core';
import { compactCount } from '../../shared/news-core';
import { timeAgo } from './time';

const SOURCE_NAME: Record<NewsSource, string> = {
  hackernews: 'hacker news',
  reddit: 'reddit',
  github: 'github',
  googlenews: 'google news',
  rss: 'feeds',
};

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "hn 412", "r/LocalLLaMA 1.2k", "github ★2.3k", or just the feed's name. */
function chipText(m: NewsMention): string {
  if (m.engagement === null) return m.label;
  return m.source === 'github' ? `${m.label} ★${compactCount(m.engagement)}` : `${m.label} ${compactCount(m.engagement)}`;
}

function RankingLine({ briefing, hasKey, onOpenSettings }: { briefing: NewsBriefing; hasKey: boolean; onOpenSettings: () => void }) {
  if (briefing.ranking === 'ai') {
    return <div className="pulse-status pulse-status--ok">ranked by {briefing.rankedBy ?? 'AI'} (your AI key)</div>;
  }
  if (briefing.aiNote !== null) return <div className="pulse-status pulse-status--error">{briefing.aiNote}</div>;
  return (
    <div className="pulse-status">
      <span>{hasKey ? 'sorted by popularity — refresh to rank with your AI key' : 'sorted by popularity — add an AI key in settings to get one-line summaries'}</span>
      {!hasKey && (
        <button type="button" className="pulse-ilnk pulse-news__fix" onClick={onOpenSettings}>
          settings
        </button>
      )}
    </div>
  );
}

export function NewsView({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [state, setState] = useState<NewsState | null>(null);
  // null = follow the newest day, so the view rolls over at midnight by itself.
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hasKey, setHasKey] = useState(false);

  useEffect(() => {
    void window.pulse.news.get().then(setState);
    void window.pulse.ai.status().then((s) => setHasKey(s.hasKey));
    const stop = window.pulse.news.onChange(setState);
    // Opening the tab builds only if today's briefing is missing.
    setBusy(true);
    void window.pulse.news
      .refresh(false)
      .then(setState)
      .finally(() => setBusy(false));
    return stop;
  }, []);

  const refresh = () => {
    if (busy || state?.building === true) return;
    setBusy(true);
    // A key may have been added in settings since the tab opened.
    void window.pulse.ai.status().then((s) => setHasKey(s.hasKey));
    void window.pulse.news
      .refresh(true)
      .then(setState)
      .finally(() => setBusy(false));
  };

  if (state === null) return null;

  const now = Date.now();
  const { briefings, error } = state;
  const working = busy || state.building;
  const shown = briefings.find((b) => b.day === picked) ?? briefings[0];

  return (
    <div className="pulse-trend pulse-news">
      <h3 className="pulse-section__title">ai news · top stories today</h3>

      {error !== null && (
        <div className="pulse-status pulse-status--error">
          <span>{error}</span>
          <button type="button" className="pulse-status__fix" onClick={refresh} disabled={working}>
            {working ? '…' : 'retry'}
          </button>
        </div>
      )}

      {briefings.length > 0 && (
        <div className="pulse-days" role="tablist" aria-label="Day">
          {briefings.map((b) => (
            <button
              key={b.day}
              type="button"
              role="tab"
              aria-selected={b.day === shown.day}
              className={`pulse-when__preset ${b.day === shown.day ? 'is-on' : ''}`}
              onClick={() => setPicked(b.day === briefings[0].day ? null : b.day)}
            >
              {dayLabel(b.day, now)}
            </button>
          ))}
        </div>
      )}

      {shown === undefined ? (
        <p className="pulse-empty">{working ? '— collecting today’s AI news —' : error === null ? '— nothing collected yet —' : ''}</p>
      ) : (
        <>
          <div className="pulse-trend__meta">
            <span>
              {dayLabel(shown.day, now)} · as of {clock(shown.builtAt)}
            </span>
            {shown.day === briefings[0].day && (
              <button type="button" className="pulse-ilnk" onClick={refresh} disabled={working}>
                {working ? 'collecting…' : 'refresh'}
              </button>
            )}
          </div>

          <RankingLine briefing={shown} hasKey={hasKey} onOpenSettings={onOpenSettings} />
          {shown.sourceErrors.map((e) => (
            <div key={e.source} className="pulse-status pulse-news__srcerr">
              {SOURCE_NAME[e.source]}: {e.error}
            </div>
          ))}

          {shown.items.map((item, i) => (
            <article key={item.id} className="pulse-repo pulse-news__item">
              <div className="pulse-repo__head">
                <span className="pulse-repo__rank pulse-news__rank">{i + 1}</span>
                <button
                  type="button"
                  className="pulse-news__title"
                  title={item.url}
                  onClick={() => void window.pulse.app.openExternal(item.url)}
                >
                  {item.title}
                </button>
              </div>
              {item.summary !== null ? (
                <p className="pulse-repo__desc">{item.summary}</p>
              ) : (
                item.snippet !== '' && <p className="pulse-repo__desc pulse-news__snippet">{item.snippet}</p>
              )}
              <div className="pulse-repo__meta pulse-news__meta">
                {item.mentions.map((m) => (
                  <button
                    key={m.label}
                    type="button"
                    className="pulse-news__chip"
                    disabled={m.discussionUrl === null}
                    title={m.discussionUrl === null ? m.label : `Open the discussion on ${m.label}`}
                    onClick={() => m.discussionUrl !== null && void window.pulse.app.openExternal(m.discussionUrl)}
                  >
                    {chipText(m)}
                  </button>
                ))}
                {item.publishedAt !== null && <span className="pulse-news__ago">{timeAgo(item.publishedAt, now)}</span>}
              </div>
            </article>
          ))}

          {briefings.length === 1 && (
            <p className="pulse-trend__note">
              One briefing is kept per day for 30 days. Set when it is collected, and which sources it reads, in settings.
            </p>
          )}
        </>
      )}
    </div>
  );
}
