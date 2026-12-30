/**
 * Trending: the top of the day from GitHub (ten repositories) or Hugging Face
 * (five models), with a switch between the two and a toggle per saved day.
 *
 * Neither site keeps a history of its trending list, so the days on offer are
 * the ones Pulse was running on — the list grows by one each day from first use.
 */
import { useEffect, useState } from 'react';
import type { TrendingRepo, TrendingSource, TrendingState } from '../../shared/types';
import { TRENDING_SOURCES } from '../../shared/types';
import { dayLabel } from '../../shared/trending-core';

const count = (n: number) => n.toLocaleString('en-US');

const SOURCE: Record<TrendingSource, { tab: string; title: string; site: string; things: string }> = {
  github: { tab: 'github', title: 'github trending · top 10 repos per day', site: 'GitHub', things: 'repositories' },
  huggingface: { tab: 'hugging face', title: 'hugging face trending · top 5 models per day', site: 'Hugging Face', things: 'models' },
};

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The line under a repo: language and stars for GitHub; task, likes and downloads for a model. */
function Meta({ repo, source, isToday }: { repo: TrendingRepo; source: TrendingSource; isToday: boolean }) {
  if (source === 'huggingface') {
    return (
      <div className="pulse-repo__meta">
        {repo.language ?? 'model'} · ♥ {count(repo.stars)}
        {repo.downloads !== undefined && repo.downloads > 0 && <> · ↓ {count(repo.downloads)} downloads</>}
      </div>
    );
  }
  return (
    <div className="pulse-repo__meta">
      {repo.language ?? 'no language'} · ★ {count(repo.stars)}
      {repo.starsToday > 0 && (
        <span className="pulse-repo__today">
          {' '}
          · +{count(repo.starsToday)} {isToday ? 'today' : 'that day'}
        </span>
      )}
    </div>
  );
}

function TrendingList({ source }: { source: TrendingSource }) {
  const [state, setState] = useState<TrendingState | null>(null);
  // null = follow the newest day, so the view rolls over at midnight by itself.
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.pulse.trending.get(source).then(setState);
    const stop = window.pulse.trending.onChange((from, next) => {
      if (from === source) setState(next);
    });
    // Opening the list fetches only if today's is missing or due.
    setBusy(true);
    void window.pulse.trending
      .refresh(source, false)
      .then(setState)
      .finally(() => setBusy(false));
    return stop;
  }, [source]);

  const refresh = () => {
    if (busy) return;
    setBusy(true);
    void window.pulse.trending
      .refresh(source, true)
      .then(setState)
      .finally(() => setBusy(false));
  };

  if (state === null) return null;

  const now = Date.now();
  const { days, error } = state;
  const shown = days.find((d) => d.day === picked) ?? days[0];
  const isToday = shown !== undefined && dayLabel(shown.day, now) === 'today';
  const { site } = SOURCE[source];

  return (
    <>
      <h3 className="pulse-section__title">{SOURCE[source].title}</h3>

      {error !== null && (
        <div className="pulse-status pulse-status--error">
          <span>{error}</span>
          <button type="button" className="pulse-status__fix" onClick={refresh} disabled={busy}>
            {busy ? '…' : 'retry'}
          </button>
        </div>
      )}

      {days.length > 0 && (
        <div className="pulse-days" role="tablist" aria-label="Day">
          {days.map((d) => (
            <button
              key={d.day}
              type="button"
              role="tab"
              aria-selected={d.day === shown.day}
              className={`pulse-when__preset ${d.day === shown.day ? 'is-on' : ''}`}
              onClick={() => setPicked(d.day === days[0].day ? null : d.day)}
            >
              {dayLabel(d.day, now)}
            </button>
          ))}
        </div>
      )}

      {shown === undefined ? (
        <p className="pulse-empty">{busy ? '— fetching today’s list —' : error === null ? '— nothing fetched yet —' : ''}</p>
      ) : (
        <>
          <div className="pulse-trend__meta">
            <span>
              {dayLabel(shown.day, now)} · as of {clock(shown.fetchedAt)}
            </span>
            {shown.day === days[0].day && (
              <button type="button" className="pulse-ilnk" onClick={refresh} disabled={busy}>
                {busy ? 'fetching…' : 'refresh'}
              </button>
            )}
          </div>

          {shown.repos.map((repo) => (
            <article key={repo.fullName} className="pulse-repo">
              <div className="pulse-repo__head">
                <span className="pulse-repo__rank">{repo.rank}</span>
                <button
                  type="button"
                  className="pulse-repo__name"
                  title={`Open ${repo.fullName} on ${site}`}
                  onClick={() => void window.pulse.app.openExternal(repo.url)}
                >
                  {repo.fullName}
                </button>
              </div>
              {repo.description !== '' && <p className="pulse-repo__desc">{repo.description}</p>}
              <Meta repo={repo} source={source} isToday={isToday} />
            </article>
          ))}

          {days.length === 1 && (
            <p className="pulse-trend__note">
              History starts today. {site} keeps no past trending lists, so a new day appears here each day Pulse runs.
            </p>
          )}
        </>
      )}
    </>
  );
}

export function TrendingView() {
  const [source, setSource] = useState<TrendingSource>('github');
  return (
    <div className="pulse-trend">
      <div className="pulse-source" role="tablist" aria-label="Source">
        {TRENDING_SOURCES.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={s === source}
            className={`pulse-source__tab ${s === source ? 'is-on' : ''}`}
            onClick={() => setSource(s)}
          >
            {SOURCE[s].tab}
          </button>
        ))}
      </div>
      {/* Keyed so each source keeps its own picked day and fetch state. */}
      <TrendingList key={source} source={source} />
    </div>
  );
}
