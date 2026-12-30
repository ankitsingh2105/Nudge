/**
 * Panel root. Eight tabs — Slack, ClickUp, Tasks, Timer, Calendar, Trending, AI news, Artifacts — plus a settings screen.
 * The Slack and ClickUp tabs show that source's notifications (and the setup /
 * re-auth flow when creds are missing or stale). Tasks is the local task/timer
 * view and works with no credentials at all, as does Timer (a stopwatch and a
 * countdown); so does GitHub (trending repos,
 * read from the public page). Calendar needs only the calendar's own private
 * address, pasted on that tab.
 */
import { useCallback, useEffect, useState, useRef } from 'react';
import { asColor, COLORS, type ColorName } from '../../shared/colors';
import type { AppStatus, CalendarState, Notification, NotifSource, ReauthState, SourceStatus, Task } from '../../shared/types';
import { startOfLocalDay } from '../../shared/calendar-core';
import { Setup } from './Setup';
import { SearchView } from './SearchView';
import { Feed } from './Feed';
import { Settings } from './Settings';
import { TaskView } from './TaskView';
import { TimerView } from './TimerView';
import { TrendingView } from './TrendingView';
import { NewsView } from './NewsView';
import { CalendarView } from './CalendarView';
import { ArtifactsView } from './ArtifactsView';
import { useIsMac } from './platform';

type View = 'slack' | 'clickup' | 'tasks' | 'timer' | 'github' | 'news' | 'calendar' | 'artifacts';
const NO_REAUTH: ReauthState = { inbox: false, slack: false };
const SLACK_SOURCES: NotifSource[] = ['slack'];
const CLICKUP_SOURCES: NotifSource[] = ['clickup_mention', 'clickup_assigned'];
const VIEWS: View[] = ['slack', 'clickup', 'tasks', 'timer', 'github', 'news', 'calendar', 'artifacts'];

/** A source that is not delivering — its tab gets a marker so it is visible from any tab. */
const broken = (s: SourceStatus | undefined) => s !== undefined && s.state !== 'ok' && s.state !== 'pending';

export function App() {
  const [view, setView] = useState<View>('slack');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [feed, setFeed] = useState<Notification[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [calendar, setCalendar] = useState<CalendarState | null>(null);
  // For the Timer tab's dot: is the stopwatch or the countdown running, or has the countdown rung?
  const [clock, setClock] = useState({ stopwatch: false, countdown: false, rang: false });
  const [reauth, setReauth] = useState<ReauthState>(NO_REAUTH);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const isMac = useIsMac();
  // ⌘F opens search from any tab.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowSettings(false);
        setShowSearch(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [setupMode, setSetupMode] = useState<'full' | 'inbox'>('full');
  // Force the setup screen even when already configured (adding/updating an account).
  const [forceSetup, setForceSetup] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const accent = useRef<ColorName>('green');
  const applyTheme = useCallback((t: 'dark' | 'light', color?: ColorName) => {
    if (color !== undefined) accent.current = color;
    setTheme(t);
    const root = document.documentElement;
    root.setAttribute('data-theme', t);
    // Green is the stylesheet's own accent; any other colour overrides it.
    if (accent.current === 'green') {
      root.removeAttribute('data-accent');
      root.style.removeProperty('--green');
    } else {
      root.setAttribute('data-accent', accent.current);
      root.style.setProperty('--green', COLORS[accent.current][t]);
    }
  }, []);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    void window.pulse.settings.set({ theme: next });
  };

  const loadFeed = useCallback(() => {
    void window.pulse.feed.list().then(setFeed);
  }, []);
  const loadTasks = useCallback(() => {
    void window.pulse.tasks.list().then(setTasks);
  }, []);

  const refresh = useCallback(() => {
    void window.pulse.creds.status().then((status) => setConfigured(status.configured));
  }, []);

  useEffect(() => {
    refresh();
    loadFeed();
    loadTasks();
    void window.pulse.feed.pollNow().then(setFeed);
    void window.pulse.settings.get().then((s) => applyTheme(s.theme, asColor(s.themeColor)));
    window.pulse.panel.onRefresh(loadFeed);
    window.pulse.panel.onReauth(setReauth);
    window.pulse.tasks.onRefresh(loadTasks);
    void window.pulse.status.get().then(setStatus);
    window.pulse.status.onChange(setStatus);
    void window.pulse.calendar.get().then(setCalendar);
    window.pulse.calendar.onChange(setCalendar);
    const onStopwatch = (s: { running: boolean }) => setClock((c) => ({ ...c, stopwatch: s.running }));
    const onCountdown = (s: { running: boolean; firedAt: number | null }) =>
      setClock((c) => ({ ...c, countdown: s.running, rang: s.firedAt !== null }));
    void window.pulse.stopwatch.get().then(onStopwatch);
    window.pulse.stopwatch.onChange(onStopwatch);
    void window.pulse.countdown.get().then(onCountdown);
    window.pulse.countdown.onChange(onCountdown);
    // An alarm brings the panel up on its own tab: Tasks for a task, Calendar for a meeting, Timer for a countdown.
    window.pulse.panel.onView((next) => {
      if (!VIEWS.includes(next as View)) return;
      setShowSettings(false);
      setForceSetup(false);
      setView(next as View);
      loadTasks();
      void window.pulse.calendar.get().then(setCalendar);
    });
  }, [refresh, loadFeed, loadTasks, applyTheme]);

  if (configured === null) return <div className="pulse-shell" />;

  const slackCount = feed.filter((n) => n.source === 'slack').length;
  const clickupCount = feed.filter((n) => n.source !== 'slack').length;
  const taskCount = tasks.filter((t) => t.status !== 'done').length;
  // Meetings still to come (or under way) today.
  const dayEnd = startOfLocalDay(Date.now()) + 86_400_000;
  const meetingCount = (calendar?.events ?? []).filter((e) => !e.allDay && e.endMs > Date.now() && e.startMs < dayEnd).length;
  // Only the optional private-inbox session still uses the banner; Slack and
  // the ClickUp token report through their status line instead.
  const needsReauth = reauth.inbox;
  const slackBroken = broken(status?.slack);
  const clickupBroken = broken(status?.clickupAssigned) || broken(status?.clickupMentions);
  const openSetup = () => {
    setSetupMode('full');
    setForceSetup(true);
  };
  const openCalendar = () => {
    setShowSettings(false);
    setForceSetup(false);
    setView('calendar');
  };

  // Switching tabs closes the connect screen: opened from Slack, it used to
  // replace the working ClickUp list too until it was cancelled.
  const tab = (id: View, label: string, count: number, warn = false, dot: 'on' | 'rang' | null = null) => (
    <button type="button" className={`pulse-tab ${view === id && !showSettings && !showSearch ? 'is-active' : ''}`} onClick={() => { setView(id); setShowSettings(false); setShowSearch(false); setForceSetup(false); }}>
      {label}
      {count > 0 && <span className="pulse-tab__n"> {count}</span>}
      {warn && <span className="pulse-tab__warn" title="not connected"> !</span>}
      {dot !== null && <span className={`pulse-tab__dot ${dot === 'rang' ? 'is-rang' : ''}`} title={dot === 'rang' ? "time's up" : 'running'} />}
    </button>
  );

  const feedPane = (sources: NotifSource[]) =>
    !configured || forceSetup ? (
      <Setup
        mode={setupMode}
        onCalendar={openCalendar}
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
            <span>clickup inbox session expired</span>
            <button
              type="button"
              className="pulse-banner__action"
              onClick={() => {
                setSetupMode('inbox');
                setForceSetup(true);
              }}
            >
              fix
            </button>
          </div>
        )}
        <Feed items={feed} sources={sources} status={status} onConnect={openSetup} />
      </>
    );

  return (
    <div className="pulse-shell">
      <header className="pulse-titlebar">
        {/* Nudge's mark: the same blob as the widget and the menu-bar icon. */}
        <svg className="pulse-logo" viewBox="20 24 60 56" role="img" aria-label="Nudge">
          <title>Nudge</title>
          <rect x="28" y="24" width="44" height="10" />
          <rect x="20" y="34" width="60" height="38" />
          <rect x="28" y="72" width="44" height="8" />
          <rect className="pulse-logo__eye" x="34" y="44" width="9" height="14" />
          <rect className="pulse-logo__eye" x="57" y="44" width="9" height="14" />
        </svg>
        <div className="pulse-tabs">
          {tab('slack', 'slack', slackCount, slackBroken)}
          {tab('clickup', 'clickup', clickupCount, clickupBroken)}
          {tab('tasks', 'tasks', taskCount)}
          {tab('timer', 'timer', 0, false, clock.rang ? 'rang' : clock.stopwatch || clock.countdown ? 'on' : null)}
          {tab('calendar', 'calendar', meetingCount)}
          {tab('github', 'trend', 0)}
          {tab('news', 'news', 0)}
          {tab('artifacts', 'artifacts', 0)}
        </div>
        <div className="pulse-head-actions">
          <button
            type="button"
            className={`pulse-gear pulse-gear--search ${showSearch ? 'is-on' : ''}`}
            aria-label="Search"
            title={`Search everything — ${isMac ? '⌘F' : 'Ctrl+F'}`}
            onClick={() => {
              setShowSearch((v) => !v);
              setShowSettings(false);
            }}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <circle cx="6.8" cy="6.8" r="4.8" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <path d="M10.4 10.4 14.2 14.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            </svg>
          </button>
          <button type="button" className="pulse-theme" aria-label="Toggle theme" title="Toggle light/dark" onClick={toggleTheme}>
            ◐
          </button>
          <button
            type="button"
            className={`pulse-gear ${showSettings ? 'is-on' : ''}`}
            aria-label="Settings"
            onClick={() => {
              setShowSettings((v) => !v);
              setShowSearch(false);
            }}
          >
            ⚙
          </button>
        </div>
      </header>

      <main className="pulse-body">
        {showSearch && !showSettings ? (
          <SearchView />
        ) : showSettings ? (
          <Settings
            onThemeColor={(c) => applyTheme(theme, c)}
            onClose={() => setShowSettings(false)}
            onCalendar={openCalendar}
            onManage={() => {
              setSetupMode('full');
              setForceSetup(true);
              setShowSettings(false);
              setView('slack');
            }}
          />
        ) : view === 'tasks' ? (
          <TaskView />
        ) : view === 'timer' ? (
          <TimerView />
        ) : view === 'github' ? (
          <TrendingView />
        ) : view === 'news' ? (
          <NewsView
            onOpenSettings={() => {
              setShowSearch(false);
              setShowSettings(true);
            }}
          />
        ) : view === 'calendar' ? (
          <CalendarView state={calendar} onState={setCalendar} />
        ) : view === 'artifacts' ? (
          <ArtifactsView />
        ) : view === 'clickup' ? (
          feedPane(CLICKUP_SOURCES)
        ) : (
          feedPane(SLACK_SOURCES)
        )}
      </main>
    </div>
  );
}
