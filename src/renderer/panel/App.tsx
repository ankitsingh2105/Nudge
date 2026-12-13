/**
 * Panel root. Routes between the setup screen (no credentials) and the feed.
 * The feed itself is a placeholder until Task 9.
 */
import { useCallback, useEffect, useState } from 'react';
import { Setup } from './Setup';

type Route = 'loading' | 'setup' | 'feed';

export function App() {
  const [route, setRoute] = useState<Route>('loading');

  const refresh = useCallback(() => {
    void window.pulse.creds.status().then((status) => {
      setRoute(status.configured ? 'feed' : 'setup');
    });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (route === 'loading') return <div className="pulse-shell" />;

  return (
    <div className="pulse-shell">
      <header className="pulse-titlebar">Pulse</header>
      <main className="pulse-body">
        {route === 'setup' ? (
          <Setup onSaved={refresh} />
        ) : (
          <p className="pulse-placeholder">Your Slack &amp; ClickUp mentions will appear here.</p>
        )}
      </main>
    </div>
  );
}
