/// <reference types="vite/client" />

import type { StopwatchState } from '../shared/stopwatch-core';
import type { CountdownState } from '../shared/countdown-core';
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

export type ArtifactResult = { ok: true; artifacts: Artifact[] } | { ok: false; error: string };

/**
 * The renderer-facing shape of `window.pulse`, kept structural rather than
 * imported from the preload so the two sides do not share a module.
 */
export interface PulseApi {
  creds: {
    status: () => Promise<CredsStatus>;
    set: (input: CredentialsInput) => Promise<CredsSaveResult>;
    setInbox: (inbox: Partial<ClickupInboxCreds>) => Promise<CredsSaveResult>;
  };
  feed: {
    list: () => Promise<Notification[]>;
    pollNow: () => Promise<Notification[]>;
  };
  history: {
    search: (query: string) => Promise<import('../shared/history-core').SearchResult>;
    status: () => Promise<import('../shared/history-core').HistoryStatus>;
    answer: (query: string) => Promise<import('../shared/answer-core').AnswerResult>;
  };
  ai: {
    status: () => Promise<import('../shared/answer-core').AiStatus>;
    set: (input: {
      provider?: import('../shared/answer-core').AiProvider;
      model?: string;
      key?: string;
      clearKey?: boolean;
    }) => Promise<import('../shared/answer-core').AiStatus>;
  };
  reply: (target: ReplyTarget, text: string) => Promise<ReplyResult>;
  status: {
    get: () => Promise<AppStatus>;
    check: () => Promise<AppStatus>;
    onChange: (fn: (status: AppStatus) => void) => void;
  };
  app: {
    openExternal: (url: string) => Promise<void>;
    info: () => Promise<{ packaged: boolean; version: string; hotkey: string; platform: string }>;
  };
  tasks: {
    list: () => Promise<Task[]>;
    add: (title: string, startAt: number | null, durationMs: number) => Promise<Task[]>;
    ack: (id: string) => Promise<Task[]>;
    snooze: (id: string, ms: number) => Promise<Task[]>;
    start: (id: string, durationMs: number) => Promise<Task[]>;
    extend: (id: string, durationMs: number) => Promise<Task[]>;
    edit: (id: string, edit: TaskEdit) => Promise<Task[]>;
    complete: (id: string) => Promise<Task[]>;
    delete: (id: string) => Promise<Task[]>;
    onRefresh: (fn: () => void) => void;
  };
  stopwatch: {
    get: () => Promise<StopwatchState>;
    start: () => Promise<StopwatchState>;
    pause: () => Promise<StopwatchState>;
    reset: () => Promise<StopwatchState>;
    lap: () => Promise<StopwatchState>;
    onChange: (fn: (state: StopwatchState) => void) => () => void;
  };
  countdown: {
    get: () => Promise<CountdownState>;
    set: (durationMs: number, label: string) => Promise<CountdownState>;
    start: () => Promise<CountdownState>;
    pause: () => Promise<CountdownState>;
    reset: () => Promise<CountdownState>;
    add: (ms: number) => Promise<CountdownState>;
    dismiss: () => Promise<CountdownState>;
    onChange: (fn: (state: CountdownState) => void) => () => void;
  };
  trending: {
    get: (source: TrendingSource) => Promise<TrendingState>;
    refresh: (source: TrendingSource, force?: boolean) => Promise<TrendingState>;
    onChange: (fn: (source: TrendingSource, state: TrendingState) => void) => () => void;
  };
  news: {
    get: () => Promise<NewsState>;
    refresh: (force?: boolean) => Promise<NewsState>;
    onChange: (fn: (state: NewsState) => void) => () => void;
  };
  artifacts: {
    list: () => Promise<Artifact[]>;
    add: (title: string, link: string) => Promise<ArtifactResult>;
    edit: (id: string, title: string, link: string) => Promise<ArtifactResult>;
    delete: (id: string) => Promise<Artifact[]>;
  };
  calendar: {
    get: () => Promise<CalendarState>;
    refresh: (force?: boolean) => Promise<CalendarState>;
    setUrl: (url: string) => Promise<CalendarSaveResult>;
    signInGoogle: (clientId: string, clientSecret: string) => Promise<CalendarSaveResult>;
    signInGoogleFromFile: () => Promise<CalendarSaveResult | { ok: false; error: null }>;
    useMac: () => Promise<CalendarSaveResult>;
    openMacSettings: (which: 'accounts' | 'privacy') => Promise<void>;
    disconnect: () => Promise<CalendarState>;
    join: (id: string) => Promise<CalendarState>;
    dismiss: (id: string) => Promise<CalendarState>;
    onChange: (fn: (state: CalendarState) => void) => void;
  };
  settings: {
    get: () => Promise<AppSettings>;
    set: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  };
  panel: {
    toggle: () => Promise<void>;
    close: () => Promise<void>;
    onRefresh: (fn: () => void) => void;
    onReauth: (fn: (state: ReauthState) => void) => void;
    onView: (fn: (view: string) => void) => void;
  };
  widget: {
    setEdge: (edge: WidgetEdge) => Promise<void>;
    reportHover: (hovering: boolean) => void;
    openPanel: () => void;
    dragStart: (offsetX: number, offsetY: number) => void;
    dragEnd: () => void;
    onCount: (fn: (count: number) => void) => void;
    onAlert: (fn: (opts?: { force?: boolean; text?: string }) => void) => void;
    demo: (kind: string) => Promise<void>;
    onAlarm: (fn: (text?: string) => void) => void;
    onEdge: (fn: (edge: WidgetEdge) => void) => void;
    onCorner: (fn: (corner: WidgetCorner) => void) => void;
    onBadgeSize: (fn: (px: number) => void) => void;
    onSettings: (fn: (settings: AppSettings) => void) => void;
  };
}

declare global {
  interface Window {
    pulse: PulseApi;
  }
}
