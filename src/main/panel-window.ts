/**
 * The panel: setup when there are no credentials, the feed otherwise. A
 * frameless window positioned next to the widget so it reads as having opened
 * from it. Adapted from digistay-desktop; only the external-link helper differs.
 */
import { DEMO } from './demo';
import { app, BrowserWindow, screen } from 'electron';
import { openExternally } from './external';
import { join } from 'node:path';
import { getBadgeBounds } from './widget-window';
import { log } from './log';

let panel: BrowserWindow | null = null;
// Wide enough for six tabs with their counts (it was 390 with four).
const PANEL_W = 460;
const PANEL_H = 580;

function panelSize(area: { width: number; height: number }): { width: number; height: number } {
  return {
    width: Math.min(PANEL_W, Math.max(300, Math.round(area.width * 0.9))),
    height: Math.min(PANEL_H, Math.max(360, Math.round(area.height * 0.72))),
  };
}

let quitting = false;
app.on('before-quit', () => {
  quitting = true;
});

export function getPanel(): BrowserWindow | null {
  return panel !== null && !panel.isDestroyed() ? panel : null;
}

/**
 * Sends to the panel only when it is safe to. `getPanel()` guards a destroyed
 * window, but in dev the render frame can be disposed (HMR reload, a hidden
 * panel) while the webContents object lingers, and `.send()` then throws
 * "Render frame was disposed" straight into the poll timer. The try/catch is
 * the only reliable guard against that race.
 */
export function sendToPanel(channel: string, ...args: unknown[]): void {
  const p = getPanel();
  if (p === null || p.webContents.isDestroyed()) return;
  try {
    p.webContents.send(channel, ...args);
  } catch {
    // Frame disposed between the check and the send — ignore.
  }
}

export function togglePanel(): void {
  if (getPanel() !== null && panel !== null) {
    if (panel.isVisible()) {
      panel.hide();
    } else {
      positionNextToWidget();
      joinCurrentSpace();
      panel.show();
      markShown();
      panel.focus();
    }
    return;
  }
  createPanelWindow();
}

/** Show the panel (never hide it) — for a launch, a hotkey, or a second instance. */
export function showPanel(): void {
  if (getPanel() !== null && panel !== null && panel.isVisible()) {
    panel.focus();
    return;
  }
  togglePanel();
}

/** The view the panel should open on once its renderer has loaded. */
let pendingView: string | null = null;

/** Alarms (meeting or task ids) that have already opened the panel once. */
const openedForAlarm = new Set<string>();

/**
 * Put the panel on screen for an alarm, on the tab that is ringing (Tasks for a
 * task, Calendar for a meeting) — once per alarm. A missed alarm re-rings
 * every 30 seconds, but repeats only ring the widget: re-opening the panel
 * each time put it back on screen right after you closed it.
 *
 * It opens focused, like a click on the badge, so a click anywhere else hides
 * it. Opened without focus it never got the blur, and stayed up however often
 * you clicked outside it.
 */
export function showPanelForAlarm(view: 'tasks' | 'calendar' = 'tasks', alarmKeys: string[] = []): void {
  const fresh = alarmKeys.length === 0 || alarmKeys.some((k) => !openedForAlarm.has(k));
  alarmKeys.forEach((k) => openedForAlarm.add(k));
  if (!fresh) return;
  const existing = getPanel();
  if (existing === null) {
    pendingView = view;
    createPanelWindow();
    return;
  }
  sendToPanel('panel:view', view);
  if (existing.isVisible()) return;
  showPanel();
}

/** Open the panel on a given tab — what a click on the badge does right after an alert. */
export function showPanelOn(view: string): void {
  if (getPanel() === null) {
    pendingView = view;
    createPanelWindow();
    return;
  }
  sendToPanel('panel:view', view);
  showPanel();
}

/** Re-join the panel to the CURRENT Space every time it is shown (macOS). */
function joinCurrentSpace(): void {
  if (process.platform === 'win32') return;
  getPanel()?.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

function markShown(): void {
  shownAt = Date.now();
}

/** How long after showing a blur is noise rather than a dismissal. */
const BLUR_GRACE_MS = 400;
let shownAt = 0;
const PANEL_GAP = 10;

/** Opens the panel beside the BADGE, not beside the badge's oversized window. */
function positionNextToWidget(): void {
  const badge = getBadgeBounds();
  if (panel === null || badge === null) return;

  const area = screen.getDisplayMatching(badge).workArea;
  const { width, height } = panelSize(area);

  const left = badge.x - width - PANEL_GAP;
  const x = left > area.x ? left : badge.x + badge.width + PANEL_GAP;

  const below = badge.y;
  const above = badge.y + badge.height - height;
  const y = below + height <= area.y + area.height ? below : above;

  panel.setBounds({
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))),
    width,
    height,
  });
}

export function createPanelWindow(inactive = false): BrowserWindow {
  panel = new BrowserWindow({
    width: PANEL_W,
    height: PANEL_H,
    frame: false,
    resizable: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#141019', // dark, so there is no white flash before CSS paints
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false },
  });

  panel.on('closed', () => {
    panel = null;
  });
  if (process.platform !== 'win32') {
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  panel.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });
  // Closing the panel only hides it — except while the app is quitting, when
  // vetoing the close would veto the quit itself and leave Pulse unkillable.
  panel.on('close', (event) => {
    if (quitting) return;
    if (panel && !panel.isDestroyed()) {
      event.preventDefault();
      panel.hide();
    }
  });
  panel.on('blur', () => {
    if (Date.now() - shownAt < BLUR_GRACE_MS) return;
    if (DEMO) return; // demo mode: stays up so it can be filmed
    if (getPanel()?.isVisible()) log('panel', 'lost focus — hidden');
    getPanel()?.hide();
  });
  panel.on('hide', () => onHidden?.());
  panel.on('show', () => onShown?.());

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    void panel.loadURL(`${devUrl}/panel/index.html`);
  } else {
    void panel.loadFile(join(__dirname, '../renderer/panel/index.html'));
  }

  panel.webContents.on('did-finish-load', () => {
    if (pendingView === null) return;
    sendToPanel('panel:view', pendingView);
    pendingView = null;
  });

  const reveal = (): void => {
    if (panel === null || panel.isDestroyed() || panel.isVisible()) return;
    positionNextToWidget();
    joinCurrentSpace();
    if (inactive) {
      panel.showInactive();
      markShown();
      return;
    }
    panel.show();
    markShown();
    panel.focus();
  };
  panel.webContents.once('did-finish-load', reveal);
  panel.once('ready-to-show', reveal);
  return panel;
}

let onHidden: (() => void) | null = null;
let onShown: (() => void) | null = null;

export function onPanelHidden(fn: () => void): void {
  onHidden = fn;
}

export function onPanelShown(fn: () => void): void {
  onShown = fn;
}

export function closePanel(): void {
  getPanel()?.hide();
}
