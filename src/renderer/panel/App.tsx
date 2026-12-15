/**
 * Panel root. A Feed / Tasks toggle at the top. Feed shows setup when there are
 * no credentials, else the three notification sections + re-auth banner. Tasks
 * is the local task/timer view and works with no credentials at all.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Notification, ReauthState } from '../../shared/types';
import { Setup } from './Setup';
import { Feed } from './Feed';
import { Settings } from './Settings';
import { TaskView } from './TaskView';

type View = 'feed' | 'tasks';
const NO_REAUTH: ReauthState = { inbox: false, slack: false };

export function App() {
  const [view, setView] = useState<View>('feed');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [feed, setFeed] = useState<Notification[]>([]);
  const [reauth, setReauth] = useState<ReauthState>(NO_REAUTH);
  const [showSettings, setShowSettings] = useState(false);
  const [setupMode, setSetupMode] = useState<'full' | 'inbox'>('full');
  // Force the setup screen even when already configured (adding/updating an account).
  const [forceSetup, setForceSetup] = useState(false);

  const loadFeed = useCallback(() => {
    void window.pulse.feed.list().then(setFeed);
  }, []);

  const refresh = useCallback(() => {
    void window.pulse.creds.status().then((status) => setConfigured(status.configured));
  }, []);

  useEffect(() => {
    refresh();
    loadFeed();
    void window.pulse.feed.pollNow().then(setFeed);
    window.pulse.panel.onRefresh(loadFeed);
    window.pulse.panel.onReauth(setReauth);
  }, [refresh, loadFeed]);

  if (configured === null) return <div className="pulse-shell" />;

  const needsReauth = reauth.inbox || reauth.slack;

  return (
    <div className="pulse-shell">
      <header className="pulse-titlebar">
        <div className="pulse-tabs">
          <button
            type="button"
            className={`pulse-tab ${view === 'feed' ? 'is-active' : ''}`}
            onClick={() => setView('feed')}
          >
            Feed
          </button>
          <button
            type="button"
            className={`pulse-tab ${view === 'tasks' ? 'is-active' : ''}`}
            onClick={() => setView('tasks')}
          >
            Tasks
          </button>
        </div>
        <button type="button" className="pulse-gear" aria-label="Settings" onClick={() => setShowSettings((v) => !v)}>
          ⚙
        </button>
      </header>

      <main className="pulse-body">
        {showSettings ? (
          <Settings
            onClose={() => setShowSettings(false)}
            onManage={() => {
              setSetupMode('full');
              setForceSetup(true);
              setShowSettings(false);
            }}
          />
        ) : view === 'tasks' ? (
          <TaskView />
        ) : !configured || forceSetup ? (
          <Setup
            mode={setupMode}
            onCancel={configured ? () => setForceSetup(false) : undefined}
            onSaved={() => {
              setReauth(NO_REAUTH);
              setSetupMode('full');
              setForceSetup(false);
              refresh();
              loadFeed();
            }}
          />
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
                    setSetupMode(reauth.inbox && !reauth.slack ? 'inbox' : 'full');
                    setForceSetup(true);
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
