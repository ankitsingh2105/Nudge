/**
 * The always-on-top widget: a small, frameless, transparent window that floats
 * above every other application and stays where it is put. Adapted from
 * digistay-desktop; the only change is the external-link helper.
 *
 * It does not move on its own — an alert is announced by the artwork, not by
 * the window travelling.
 */
import { BrowserWindow, screen } from 'electron';
import { openExternally } from './external';
import { join } from 'node:path';
import { BADGE_EDGE_GAP, BADGE_LAP, BADGE_PX, WIDGET_EDGE_GAP, widgetSizeFor } from '../shared/config';
import { nearestDock } from './snap';
import { JsonStore } from './store';
import { log } from './log';
import { cornerFor } from '../shared/types';
import type { BadgeSize, WidgetEdge } from '../shared/types';

let widget: BrowserWindow | null = null;
/** Default dock: bottom-right (edge 'bottom', ratio 1). */
let edge: WidgetEdge = 'bottom';
let offsetRatio = 1;

/** Where you last parked the badge, so it is still there after a restart. */
const dockStore = new JsonStore<{ dock?: { edge: WidgetEdge; offsetRatio: number } }>('nudge-ui');
const EDGES: WidgetEdge[] = ['left', 'right', 'top', 'bottom'];

function restoreDock(): void {
  const saved = dockStore.get('dock');
  if (!saved || !EDGES.includes(saved.edge) || typeof saved.offsetRatio !== 'number') return;
  edge = saved.edge;
  offsetRatio = Math.min(Math.max(saved.offsetRatio, 0), 1);
}

function saveDock(): void {
  dockStore.set('dock', { edge, offsetRatio });
}
let windowSize = widgetSizeFor('medium');
let badgePx = BADGE_PX.medium;

let dragging = false;
let dragTimer: NodeJS.Timeout | null = null;
const MAX_DRAG_MS = 60_000;
let grab = { x: 0, y: 0 };

type DockListener = (edge: WidgetEdge, offsetRatio: number) => void;
let dockListener: DockListener | null = null;

export function onDock(next: DockListener): void {
  dockListener = next;
}

/** The widget, or null if it does not exist OR has been destroyed. */
export function getWidget(): BrowserWindow | null {
  return widget !== null && !widget.isDestroyed() ? widget : null;
}

export function sendToWidget(channel: string, ...args: unknown[]): void {
  const w = getWidget();
  if (w === null || w.webContents.isDestroyed()) return;
  w.webContents.send(channel, ...args);
}

export function createWidgetWindow(): BrowserWindow {
  restoreDock();
  widget = new BrowserWindow({
    width: windowSize,
    height: windowSize,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    // Never takes focus. On Windows a focusable badge stole the keyboard from
    // the app you were typing in, and took focus from the open panel, which
    // then hid before the click that was meant to close it arrived.
    ...(process.platform === 'darwin' || process.platform === 'win32' ? { focusable: false } : {}),
    // macOS swallows the first click on a window of an app that is not in
    // front — it only brings the app forward. Without this, a click on the
    // badge while you are working in another app did nothing, and only the
    // second click opened the panel.
    acceptFirstMouse: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // The badge is never clicked before a reminder sounds, so without this
      // the WebAudio chime stays suspended by the autoplay policy.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  widget.on('closed', () => {
    widget = null;
  });

  widget.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform !== 'win32') {
    widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  widget.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    void widget.loadURL(`${devUrl}/widget/index.html`);
  } else {
    void widget.loadFile(join(__dirname, '../renderer/widget/index.html'));
  }

  const reveal = (): void => {
    const w = getWidget();
    if (w === null || w.isVisible()) return;
    w.showInactive();
    applyPosition();
    announceDock();
  };
  widget.webContents.once('did-finish-load', reveal);
  widget.once('ready-to-show', reveal);

  applyPosition();
  watchWorkArea();
  return widget;
}

function watchWorkArea(): void {
  const reposition = (): void => applyPosition();
  screen.on('display-metrics-changed', reposition);
  screen.on('display-added', reposition);
  screen.on('display-removed', reposition);
  const ticker = setInterval(reposition, 2000);
  widget?.on('closed', () => {
    clearInterval(ticker);
    screen.removeListener('display-metrics-changed', reposition);
    screen.removeListener('display-added', reposition);
    screen.removeListener('display-removed', reposition);
  });
}

function displayHere(): Electron.Display {
  const w = getWidget();
  const at = w ? w.getBounds() : { x: 0, y: 0, width: 0, height: 0 };
  return screen.getDisplayNearestPoint({ x: at.x + at.width / 2, y: at.y + at.height / 2 });
}

function workArea(): Electron.Rectangle {
  return displayHere().workArea;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function positionFor(nextEdge: WidgetEdge, ratio: number): { x: number; y: number } {
  const area = workArea();
  const safe = clamp(ratio, 0, 1);
  switch (nextEdge) {
    case 'right':
      return {
        x: area.x + area.width - windowSize - WIDGET_EDGE_GAP,
        y: Math.round(area.y + safe * (area.height - windowSize)),
      };
    case 'left':
      return {
        x: area.x + WIDGET_EDGE_GAP,
        y: Math.round(area.y + safe * (area.height - windowSize)),
      };
    case 'top':
      return {
        x: Math.round(area.x + safe * (area.width - windowSize)),
        y: area.y + WIDGET_EDGE_GAP,
      };
    case 'bottom':
      // The bottom of the WORK AREA, i.e. just above the Dock. Parked on the
      // screen's true bottom edge the badge sat on top of the Dock, where a
      // round 62px icon is indistinguishable from the app icons around it.
      return {
        x: Math.round(area.x + safe * (area.width - windowSize)),
        y: area.y + area.height - windowSize - WIDGET_EDGE_GAP,
      };
  }
}

function applyPosition(): void {
  const w = getWidget();
  if (w === null || dragging) return;
  const { x, y } = positionFor(edge, offsetRatio);
  const at = w.getBounds();
  if (at.x === x && at.y === y && at.width === windowSize && at.height === windowSize) return;
  w.setBounds({ x, y, width: windowSize, height: windowSize });
}

export function setEdge(next: WidgetEdge): void {
  edge = next;
  applyPosition();
  announceDock();
  saveDock();
}

export function getEdge(): WidgetEdge {
  return edge;
}

export function announceDock(): void {
  sendToWidget('widget:edge', edge);
  sendToWidget('widget:corner', cornerFor(edge, offsetRatio));
}

export function setDock(nextEdge: WidgetEdge, nextRatio: number): void {
  edge = nextEdge;
  offsetRatio = nextRatio;
  applyPosition();
  announceDock();
}

/** Where the VISIBLE badge is on screen, not its oversized window. */
export function getBadgeBounds(): { x: number; y: number; width: number; height: number } | null {
  const w = getWidget();
  if (w === null) return null;
  const win = w.getBounds();
  const [vertical, horizontal] = cornerFor(edge, offsetRatio).split('-');
  const x =
    horizontal === 'left'
      ? win.x + Math.round(badgePx * BADGE_LAP.left)
      : win.x + win.width - Math.round(badgePx * BADGE_LAP.right) - badgePx;
  const y =
    vertical === 'top' ? win.y + BADGE_EDGE_GAP : win.y + win.height - BADGE_EDGE_GAP - badgePx;
  return { x, y, width: badgePx, height: badgePx };
}

export function setBadgeSize(size: BadgeSize): void {
  badgePx = BADGE_PX[size];
  windowSize = widgetSizeFor(size);
  const w = getWidget();
  if (w === null) return;
  const { x, y } = positionFor(edge, offsetRatio);
  w.setBounds({ x, y, width: windowSize, height: windowSize });
  sendToWidget('widget:badgeSize', BADGE_PX[size]);
}

export function beginDrag(offsetX: number, offsetY: number): void {
  const w = getWidget();
  if (w === null || dragging) return;
  dragging = true;
  grab = { x: Math.round(offsetX), y: Math.round(offsetY) };
  const startedAt = Date.now();
  dragTimer = setInterval(() => {
    const window = getWidget();
    if (window === null) {
      endDrag();
      return;
    }
    if (Date.now() - startedAt > MAX_DRAG_MS) {
      log('widget', 'drag never released — ended by the 60s safety timer');
      endDrag();
      return;
    }
    const pointer = screen.getCursorScreenPoint();
    if (process.platform === 'win32') {
      // On a scaled Windows display, moving by position alone lets the window's
      // size creep a pixel at a time, so the size is set again on every step.
      window.setBounds({ x: pointer.x - grab.x, y: pointer.y - grab.y, width: windowSize, height: windowSize });
    } else {
      window.setPosition(pointer.x - grab.x, pointer.y - grab.y);
    }
  }, 16);
}

export function endDrag(): void {
  if (dragTimer !== null) clearInterval(dragTimer);
  dragTimer = null;
  if (!dragging) return;
  dragging = false;

  const w = getWidget();
  if (w === null) return;
  const dock = nearestDock(w.getBounds(), displayHere().workArea);
  edge = dock.edge;
  offsetRatio = dock.offsetRatio;
  applyPosition();
  announceDock();
  saveDock();
  dockListener?.(edge, offsetRatio);
}

export function setSuppressed(suppressed: boolean): void {
  const w = getWidget();
  if (w === null) return;
  if (suppressed) {
    if (w.isVisible()) w.hide();
    return;
  }
  if (!w.isVisible()) {
    w.showInactive();
    applyPosition();
  }
}

export function setClickThrough(ignore: boolean): void {
  getWidget()?.setIgnoreMouseEvents(ignore, { forward: true });
}
