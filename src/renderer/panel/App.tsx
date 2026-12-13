/**
 * Panel root. Routes between setup (no credentials) and the feed, overlays
 * settings, loads the feed on open and on every poll refresh, and shows a
 * re-auth banner when a source's credentials have gone stale.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Notification, ReauthState } from '../../shared/types';
import { Setup } from './Setup';
import { Feed } from './Feed';
import { Settings } from './Settings';

type Route = 'loading' | 'setup' | 'feed';
const NO_REAUTH: ReauthState = { inbox: false, slack: false };

export function App() {
  const [route, setRoute] = useState<Route>('loading');
  const [feed, setFeed] = useState<Notification[]>([]);
  const [reauth, setReauth] = useState<ReauthState>(NO_REAUTH);
  const [showSettings, setShowSettings] = useState(false);
  const [setupMode, setSetupMode] = useState<'full' | 'inbox'>('full');

  const loadFeed = useCallback(() => {
    void window.pulse.feed.list().then(setFeed);
  }, []);

  const refresh = useCallback(() => {
    void window.pulse.creds.status().then((status) => setRoute(status.configured ? 'feed' : 'setup'));
  }, []);

  useEffect(() => {
    refresh();
    loadFeed();
    void window.pulse.feed.pollNow().then(setFeed);
    window.pulse.panel.onRefresh(loadFeed);
    window.pulse.panel.onReauth(setReauth);
  }, [refresh, loadFeed]);

  if (route === 'loading') return <div className="pulse-shell" />;

  if (route === 'setup') {
    return (
      <div className="pulse-shell">
        <header className="pulse-titlebar">Pulse</header>
        <main className="pulse-body">
          <Setup
            mode={setupMode}
            onSaved={() => {
              setReauth(NO_REAUTH);
              setSetupMode('full');
              refresh();
              loadFeed();
            }}
          />
        </main>
      </div>
    );
  }

  const needsReauth = reauth.inbox || reauth.slack;

  return (
    <div className="pulse-shell">
      <header className="pulse-titlebar">
        <span>Pulse</span>
        <button
          type="button"
          className="pulse-gear"
          aria-label="Settings"
          onClick={() => setShowSettings((v) => !v)}
        >
          ⚙
        </button>
      </header>
      <main className="pulse-body">
        {showSettings ? (
          <Settings onClose={() => setShowSettings(false)} />
        ) : (
          <>
            {needsReauth && (
              <div className="pulse-banner">
                <span>
                  {reauth.inbox && reauth.slack
                    ? 'Slack and ClickUp mentions need re-auth.'
                    : reauth.inbox
                      ? 'ClickUp mentions need re-auth.'
                      : 'Slack needs re-auth.'}
                </span>
                <button
                  type="button"
                  className="pulse-banner__action"
                  onClick={() => {
                    // Inbox-only expiry → inbox-only form; a Slack failure needs
                    // the full form (the Slack token can't be patched alone).
                    setSetupMode(reauth.inbox && !reauth.slack ? 'inbox' : 'full');
                    setRoute('setup');
                  }}
                >
                  Fix
                </button>
              </div>
            )}
            <Feed items={feed} />
          </>
        )}
      </main>
    </div>
  );
}
