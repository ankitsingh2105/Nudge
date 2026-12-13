/// <reference types="vite/client" />

import type { CredentialsInput, CredsSaveResult, CredsStatus, WidgetCorner, WidgetEdge } from '../shared/types';

/**
 * The renderer-facing shape of `window.pulse`, kept structural rather than
 * imported from the preload so the two sides do not share a module. Later
 * tasks widen this as the bridge grows (creds, feed, reply, settings).
 */
export interface PulseApi {
  creds: {
    status: () => Promise<CredsStatus>;
    set: (input: CredentialsInput) => Promise<CredsSaveResult>;
  };
  panel: {
    toggle: () => Promise<void>;
    close: () => Promise<void>;
    onRefresh: (fn: () => void) => void;
  };
  widget: {
    setEdge: (edge: WidgetEdge) => Promise<void>;
    reportHover: (hovering: boolean) => void;
    openPanel: () => void;
    dragStart: (offsetX: number, offsetY: number) => void;
    dragEnd: () => void;
    onCount: (fn: (count: number) => void) => void;
    onAlert: (fn: () => void) => void;
    onEdge: (fn: (edge: WidgetEdge) => void) => void;
    onCorner: (fn: (corner: WidgetCorner) => void) => void;
    onBadgeSize: (fn: (px: number) => void) => void;
  };
}

declare global {
  interface Window {
    pulse: PulseApi;
  }
}
