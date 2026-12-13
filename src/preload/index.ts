/**
 * The only bridge between the renderers and the main process. contextIsolation
 * stays on and nothing from Node is exposed — the renderers get this explicit,
 * typed surface and nothing else. The panel renders Slack/ClickUp text, which
 * is untrusted, so this boundary matters.
 *
 * Task 1 exposes only the shell surface (panel toggle + widget signals). The
 * creds/feed/reply/settings surfaces are added by later tasks.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { CredentialsInput, CredsSaveResult, CredsStatus, WidgetCorner, WidgetEdge } from '../shared/types';

const api = {
  creds: {
    /** Redacted status for routing the panel — never returns the tokens. */
    status: (): Promise<CredsStatus> => ipcRenderer.invoke('creds:status'),
    set: (input: CredentialsInput): Promise<CredsSaveResult> => ipcRenderer.invoke('creds:set', input),
  },
  panel: {
    toggle: (): Promise<void> => ipcRenderer.invoke('panel:toggle'),
    close: (): Promise<void> => ipcRenderer.invoke('panel:close'),
    onRefresh: (fn: () => void): void => {
      ipcRenderer.on('panel:refresh', () => fn());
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
    onAlert: (fn: () => void): void => {
      ipcRenderer.on('widget:alert', () => fn());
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
  },
};

contextBridge.exposeInMainWorld('pulse', api);

export type PulseBridge = typeof api;
