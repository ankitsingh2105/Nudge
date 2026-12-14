/// <reference types="vite/client" />

import type {
  AppSettings,
  ClickupInboxCreds,
  CredentialsInput,
  CredsSaveResult,
  CredsStatus,
  Notification,
  ReauthState,
  ReplyResult,
  ReplyTarget,
  Task,
  WidgetCorner,
  WidgetEdge,
} from '../shared/types';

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
  reply: (target: ReplyTarget, text: string) => Promise<ReplyResult>;
  tasks: {
    list: () => Promise<Task[]>;
    add: (title: string, startAt: number | null, durationMs: number) => Promise<Task[]>;
    ack: (id: string) => Promise<Task[]>;
    start: (id: string, durationMs: number) => Promise<Task[]>;
    extend: (id: string, durationMs: number) => Promise<Task[]>;
    complete: (id: string) => Promise<Task[]>;
    delete: (id: string) => Promise<Task[]>;
    onRefresh: (fn: () => void) => void;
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
  };
  widget: {
    setEdge: (edge: WidgetEdge) => Promise<void>;
    reportHover: (hovering: boolean) => void;
    openPanel: () => void;
    dragStart: (offsetX: number, offsetY: number) => void;
    dragEnd: () => void;
    onCount: (fn: (count: number) => void) => void;
    onAlert: (fn: (opts?: { force?: boolean }) => void) => void;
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
