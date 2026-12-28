/**
 * The only bridge between the renderers and the main process. contextIsolation
 * stays on and nothing from Node is exposed — the renderers get this explicit,
 * typed surface and nothing else. The panel renders Slack/ClickUp text, which
 * is untrusted, so this boundary matters.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { HistoryStatus, SearchResult } from '../shared/history-core';
import type { StopwatchState } from '../shared/stopwatch-core';
import type { CountdownState } from '../shared/countdown-core';
import type { AiProvider, AiStatus, AnswerResult } from '../shared/answer-core';
import type {
  AppSettings,
  AppStatus,
  Artifact,
  CalendarSaveResult,
  CalendarState,
  ClickupInboxCreds,
  CredentialsInput,
  CredsSaveResult,
  CredsStatus,
  NewsState,
  Notification,
  ReauthState,
  ReplyResult,
  ReplyTarget,
  Task,
  TaskEdit,
  TrendingSource,
  TrendingState,
  WidgetCorner,
  WidgetEdge,
} from '../shared/types';

type ArtifactResult = { ok: true; artifacts: Artifact[] } | { ok: false; error: string };

const api = {
  creds: {
    /** Redacted status for routing the panel — never returns the tokens. */
    status: (): Promise<CredsStatus> => ipcRenderer.invoke('creds:status'),
    set: (input: CredentialsInput): Promise<CredsSaveResult> => ipcRenderer.invoke('creds:set', input),
    /** Re-auth path: update only the ClickUp inbox session block. */
    setInbox: (inbox: Partial<ClickupInboxCreds>): Promise<CredsSaveResult> =>
      ipcRenderer.invoke('creds:setInbox', inbox),
  },
  feed: {
    list: (): Promise<Notification[]> => ipcRenderer.invoke('feed:list'),
    pollNow: (): Promise<Notification[]> => ipcRenderer.invoke('feed:pollNow'),
  },
  history: {
    search: (query: string): Promise<SearchResult> => ipcRenderer.invoke('history:search', query),
    status: (): Promise<HistoryStatus> => ipcRenderer.invoke('history:status'),
    answer: (query: string): Promise<AnswerResult> => ipcRenderer.invoke('history:answer', query),
  },
  ai: {
    status: (): Promise<AiStatus> => ipcRenderer.invoke('ai:status'),
    set: (input: { provider?: AiProvider; model?: string; key?: string; clearKey?: boolean }): Promise<AiStatus> =>
      ipcRenderer.invoke('ai:set', input),
  },
  reply: (target: ReplyTarget, text: string): Promise<ReplyResult> =>
    ipcRenderer.invoke('feed:reply', target, text),
  status: {
    /** What each source is doing right now (connected / off / error + why). */
    get: (): Promise<AppStatus> => ipcRenderer.invoke('status:get'),
    /** Run a real, un-throttled check of every source and return the result. */
    check: (): Promise<AppStatus> => ipcRenderer.invoke('status:check'),
    onChange: (fn: (status: AppStatus) => void): void => {
      ipcRenderer.on('panel:status', (_e, status: AppStatus) => fn(status));
    },
  },
  app: {
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),
    info: (): Promise<{ packaged: boolean; version: string; hotkey: string; platform: string }> => ipcRenderer.invoke('app:info'),
  },
  tasks: {
    list: (): Promise<Task[]> => ipcRenderer.invoke('tasks:list'),
    snooze: (id: string, ms: number): Promise<Task[]> => ipcRenderer.invoke('tasks:snooze', id, ms),
    add: (title: string, startAt: number | null, durationMs: number): Promise<Task[]> =>
      ipcRenderer.invoke('tasks:add', title, startAt, durationMs),
    ack: (id: string): Promise<Task[]> => ipcRenderer.invoke('tasks:ack', id),
    start: (id: string, durationMs: number): Promise<Task[]> => ipcRenderer.invoke('tasks:start', id, durationMs),
    extend: (id: string, durationMs: number): Promise<Task[]> => ipcRenderer.invoke('tasks:extend', id, durationMs),
    edit: (id: string, edit: TaskEdit): Promise<Task[]> => ipcRenderer.invoke('tasks:edit', id, edit),
    complete: (id: string): Promise<Task[]> => ipcRenderer.invoke('tasks:complete', id),
    delete: (id: string): Promise<Task[]> => ipcRenderer.invoke('tasks:delete', id),
    onRefresh: (fn: () => void): void => {
      ipcRenderer.on('tasks:refresh', () => fn());
    },
  },
  stopwatch: {
    get: (): Promise<StopwatchState> => ipcRenderer.invoke('stopwatch:get'),
    start: (): Promise<StopwatchState> => ipcRenderer.invoke('stopwatch:start'),
    pause: (): Promise<StopwatchState> => ipcRenderer.invoke('stopwatch:pause'),
    reset: (): Promise<StopwatchState> => ipcRenderer.invoke('stopwatch:reset'),
    lap: (): Promise<StopwatchState> => ipcRenderer.invoke('stopwatch:lap'),
    /** Returns a function that stops listening. */
    onChange: (fn: (state: StopwatchState) => void): (() => void) => {
      const handler = (_e: unknown, state: StopwatchState) => fn(state);
      ipcRenderer.on('stopwatch:changed', handler);
      return () => ipcRenderer.removeListener('stopwatch:changed', handler);
    },
  },
  countdown: {
    get: (): Promise<CountdownState> => ipcRenderer.invoke('countdown:get'),
    /** Set the length (ms) and the label. A new length stops and resets it. */
    set: (durationMs: number, label: string): Promise<CountdownState> => ipcRenderer.invoke('countdown:set', durationMs, label),
    start: (): Promise<CountdownState> => ipcRenderer.invoke('countdown:start'),
    pause: (): Promise<CountdownState> => ipcRenderer.invoke('countdown:pause'),
    reset: (): Promise<CountdownState> => ipcRenderer.invoke('countdown:reset'),
    add: (ms: number): Promise<CountdownState> => ipcRenderer.invoke('countdown:add', ms),
    /** Stop a finished countdown's ringing. */
    dismiss: (): Promise<CountdownState> => ipcRenderer.invoke('countdown:dismiss'),
    /** Returns a function that stops listening. */
    onChange: (fn: (state: CountdownState) => void): (() => void) => {
      const handler = (_e: unknown, state: CountdownState) => fn(state);
      ipcRenderer.on('countdown:changed', handler);
      return () => ipcRenderer.removeListener('countdown:changed', handler);
    },
  },
  trending: {
    get: (source: TrendingSource): Promise<TrendingState> => ipcRenderer.invoke('trending:get', source),
    /** Fetch if today's list is due; `force` fetches regardless. */
    refresh: (source: TrendingSource, force = false): Promise<TrendingState> =>
      ipcRenderer.invoke('trending:refresh', source, force),
    /** Returns a function that stops listening. */
    onChange: (fn: (source: TrendingSource, state: TrendingState) => void): (() => void) => {
      const handler = (_e: unknown, source: TrendingSource, state: TrendingState) => fn(source, state);
      ipcRenderer.on('trending:state', handler);
      return () => ipcRenderer.removeListener('trending:state', handler);
    },
  },
  news: {
    get: (): Promise<NewsState> => ipcRenderer.invoke('news:get'),
    /** Build if today's briefing is missing; `force` builds regardless. */
    refresh: (force = false): Promise<NewsState> => ipcRenderer.invoke('news:refresh', force),
    /** Returns a function that stops listening. */
    onChange: (fn: (state: NewsState) => void): (() => void) => {
      const handler = (_e: unknown, state: NewsState) => fn(state);
      ipcRenderer.on('news:state', handler);
      return () => ipcRenderer.removeListener('news:state', handler);
    },
  },
  artifacts: {
    list: (): Promise<Artifact[]> => ipcRenderer.invoke('artifacts:list'),
    add: (title: string, link: string): Promise<ArtifactResult> => ipcRenderer.invoke('artifacts:add', title, link),
    edit: (id: string, title: string, link: string): Promise<ArtifactResult> =>
      ipcRenderer.invoke('artifacts:edit', id, title, link),
    delete: (id: string): Promise<Artifact[]> => ipcRenderer.invoke('artifacts:delete', id),
  },
  calendar: {
    get: (): Promise<CalendarState> => ipcRenderer.invoke('calendar:get'),
    /** Re-read the calendar; `force` skips the one-minute retry gap. */
    refresh: (force = false): Promise<CalendarState> => ipcRenderer.invoke('calendar:refresh', force),
    /** Save the private iCal address. It is checked first and never comes back to the renderer. */
    setUrl: (url: string): Promise<CalendarSaveResult> => ipcRenderer.invoke('calendar:setUrl', url),
    /** Sign in with Google in the browser, using the user's own Desktop-app OAuth client. */
    signInGoogle: (clientId: string, clientSecret: string): Promise<CalendarSaveResult> =>
      ipcRenderer.invoke('calendar:signInGoogle', clientId, clientSecret),
    /** Sign in using the client file downloaded from Google; `error: null` means the file dialog was cancelled. */
    signInGoogleFromFile: (): Promise<CalendarSaveResult | { ok: false; error: null }> =>
      ipcRenderer.invoke('calendar:signInGoogleFromFile'),
    /** Use this Mac's own calendar accounts; macOS asks for permission the first time. */
    useMac: (): Promise<CalendarSaveResult> => ipcRenderer.invoke('calendar:useMac'),
    /** Open System Settings at Internet Accounts, or at the Calendars privacy list. */
    openMacSettings: (which: 'accounts' | 'privacy'): Promise<void> => ipcRenderer.invoke('calendar:openMacSettings', which),
    disconnect: (): Promise<CalendarState> => ipcRenderer.invoke('calendar:disconnect'),
    /** Open the meeting's call and stop its alarm. */
    join: (id: string): Promise<CalendarState> => ipcRenderer.invoke('calendar:join', id),
    /** Stop the meeting's alarm without joining. */
    dismiss: (id: string): Promise<CalendarState> => ipcRenderer.invoke('calendar:dismiss', id),
    onChange: (fn: (state: CalendarState) => void): void => {
      ipcRenderer.on('calendar:state', (_e, state: CalendarState) => fn(state));
    },
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
    set: (patch: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke('settings:set', patch),
  },
  panel: {
    toggle: (): Promise<void> => ipcRenderer.invoke('panel:toggle'),
    close: (): Promise<void> => ipcRenderer.invoke('panel:close'),
    onRefresh: (fn: () => void): void => {
      ipcRenderer.on('panel:refresh', () => fn());
    },
    onReauth: (fn: (state: ReauthState) => void): void => {
      ipcRenderer.on('panel:reauth', (_e, state: ReauthState) => fn(state));
    },
    /** Main asks the panel to switch tab (a task alarm opens Tasks, a meeting alarm Calendar, a countdown Timer). */
    onView: (fn: (view: string) => void): void => {
      ipcRenderer.on('panel:view', (_e, view: string) => fn(view));
    },
  },
  widget: {
    setEdge: (edge: WidgetEdge): Promise<void> => ipcRenderer.invoke('widget:setEdge', edge),
    reportHover: (hovering: boolean): void => ipcRenderer.send('widget:hover', hovering),
    openPanel: (): void => ipcRenderer.send('widget:openPanel'),
    dragStart: (offsetX: number, offsetY: number): void =>
      ipcRenderer.send('widget:dragStart', offsetX, offsetY),
    dragEnd: (): void => ipcRenderer.send('widget:dragEnd'),
    onCount: (fn: (count: number) => void): void => {
      ipcRenderer.on('widget:count', (_e, count: number) => fn(count));
    },
    onAlert: (fn: (opts?: { force?: boolean; text?: string }) => void): void => {
      ipcRenderer.on('widget:alert', (_e, opts?: { force?: boolean; text?: string }) => fn(opts));
    },
    /** Play one kind of alert on the widget, exactly as the real thing would. */
    demo: (kind: string): Promise<void> => ipcRenderer.invoke('widget:demo', kind),
    /** A task reminder: ring properly, whatever the feed sound setting says. */
    onAlarm: (fn: (text?: string) => void): void => {
      ipcRenderer.on('widget:alarm', (_e, text?: string) => fn(text));
    },
    onEdge: (fn: (edge: WidgetEdge) => void): void => {
      ipcRenderer.on('widget:edge', (_e, edge: WidgetEdge) => fn(edge));
    },
    onCorner: (fn: (corner: WidgetCorner) => void): void => {
      ipcRenderer.on('widget:corner', (_e, corner: WidgetCorner) => fn(corner));
    },
    onBadgeSize: (fn: (px: number) => void): void => {
      ipcRenderer.on('widget:badgeSize', (_e, px: number) => fn(px));
    },
    onSettings: (fn: (settings: AppSettings) => void): void => {
      ipcRenderer.on('widget:settings', (_e, settings: AppSettings) => fn(settings));
    },
  },
};

contextBridge.exposeInMainWorld('pulse', api);

export type PulseBridge = typeof api;
