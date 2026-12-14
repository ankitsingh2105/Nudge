/**
 * The only bridge between the renderers and the main process. contextIsolation
 * stays on and nothing from Node is exposed — the renderers get this explicit,
 * typed surface and nothing else. The panel renders Slack/ClickUp text, which
 * is untrusted, so this boundary matters.
 */
import { contextBridge, ipcRenderer } from 'electron';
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
  reply: (target: ReplyTarget, text: string): Promise<ReplyResult> =>
    ipcRenderer.invoke('feed:reply', target, text),
  tasks: {
    list: (): Promise<Task[]> => ipcRenderer.invoke('tasks:list'),
    add: (title: string, startAt: number | null, durationMs: number): Promise<Task[]> =>
      ipcRenderer.invoke('tasks:add', title, startAt, durationMs),
    ack: (id: string): Promise<Task[]> => ipcRenderer.invoke('tasks:ack', id),
    start: (id: string, durationMs: number): Promise<Task[]> => ipcRenderer.invoke('tasks:start', id, durationMs),
    extend: (id: string, durationMs: number): Promise<Task[]> => ipcRenderer.invoke('tasks:extend', id, durationMs),
    complete: (id: string): Promise<Task[]> => ipcRenderer.invoke('tasks:complete', id),
    delete: (id: string): Promise<Task[]> => ipcRenderer.invoke('tasks:delete', id),
    onRefresh: (fn: () => void): void => {
      ipcRenderer.on('tasks:refresh', () => fn());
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
    onAlert: (fn: (opts?: { force?: boolean }) => void): void => {
      ipcRenderer.on('widget:alert', (_e, opts?: { force?: boolean }) => fn(opts));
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
