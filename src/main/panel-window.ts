/**
 * The panel: setup when there are no credentials, the feed otherwise. A
 * frameless window positioned next to the widget so it reads as having opened
 * from it. Adapted from digistay-desktop; only the external-link helper differs.
 */
import { DEMO } from './demo';
import { app, BrowserWindow, screen } from 'electron';
import { openExternally } from './external';
import { join } from 'node:path';
import { getBadgeBounds, getWidget } from './widget-window';
import { log } from './log';

let panel: BrowserWindow | null = null;
// Wide enough for seven tabs with their counts (it was 390 with four).
const PANEL_W = 640;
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

/** When losing focus last hid the panel. */
let hiddenByBlurAt = 0;
const JUST_HID_MS = 300;

/**
 * Windows only: true right after the panel hid itself on losing focus. There a
 * press on the tray icon (or the badge) moves focus away first, so the panel is
 * already hidden by the time the click arrives — and the click, meant to close
 * it, would open it again. macOS does not move focus on those clicks.
 */
export function panelJustHid(): boolean {
  return process.platform === 'win32' && Date.now() - hiddenByBlurAt < JUST_HID_MS;
}

/** On Windows every always-on-top window shares one layer, so the badge is lifted back over the panel. */
function keepWidgetAbove(): void {
  if (process.platform !== 'win32') return;
  const w = getWidget();
  // Only when it is showing: moving a hidden window to the top would bring it back.
  if (w !== null && w.isVisible()) w.moveTop();
}

/** `force` is for showPanel: a hotkey, an alarm or a second launch must always open it. */
export function togglePanel(force = false): void {
  if (getPanel() !== null && panel !== null) {
    if (panel.isVisible()) {
      panel.hide();
    } else {
      if (!force && panelJustHid()) return;
      positionNextToWidget();
      if (process.platform === 'win32' && panel.isMinimized()) panel.restore();
      const p = panel;
      showOnCurrentSpace(() => p.show());
      markShown();
      panel.focus();
      keepWidgetAbove();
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
  togglePanel(true);
}

/** The view the panel should open on once its renderer has loaded. */
let pendingView: string | null = null;

/** Alarms (meeting or task ids) that have already opened the panel once. */
const openedForAlarm = new Set<string>();

/**
 * Windows only. Windows will not hand focus to a window that opens by itself,
 * so a panel an alarm put up never loses focus either and would stay on screen
 * whatever you clicked. It is hidden 20 seconds after the pointer was last on
 * it (or after it opened, if the pointer never came). A pointer resting on it
 * keeps it up; a click gives it real focus, and from then on the usual
 * hide-on-click-away takes over. The pointer merely being on it is not enough
 * to stop watching: without focus there is no blur to hide it later.
 */
const ALARM_DISMISS_MS = 20_000;
let alarmDismiss: NodeJS.Timeout | null = null;
function armAlarmDismiss(): void {
  if (process.platform !== 'win32' || DEMO) return;
  if (alarmDismiss !== null) clearInterval(alarmDismiss);
  const armedAt = Date.now();
  let lastInsideAt = 0;
  let seen = false;
  const stop = (): void => {
    if (alarmDismiss !== null) clearInterval(alarmDismiss);
    alarmDismiss = null;
  };
  alarmDismiss = setInterval(() => {
    const p = getPanel();
    const late = Date.now() - armedAt > ALARM_DISMISS_MS;
    if (p === null) return stop();
    if (!p.isVisible()) {
      // A panel made just now is still loading; one that was seen and is gone was closed by hand.
      if (seen || late) stop();
      return;
    }
    seen = true;
    if (p.isFocused()) return stop();
    const c = screen.getCursorScreenPoint();
    const b = p.getBounds();
    if (c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height) {
      lastInsideAt = Date.now();
      return;
    }
    if (Date.now() - Math.max(armedAt, lastInsideAt) > ALARM_DISMISS_MS) {
      stop();
      p.hide();
    }
  }, 500);
}

/**
 * Put the panel on screen for an alarm, on the tab that is ringing (Tasks for a
 * task, Calendar for a meeting, Timer for a countdown) — once per alarm. A missed alarm re-rings
 * every 30 seconds, but repeats only ring the widget: re-opening the panel
 * each time put it back on screen right after you closed it.
 *
 * It opens focused, like a click on the badge, so a click anywhere else hides
 * it. Opened without focus it never got the blur, and stayed up however often
 * you clicked outside it.
 */
export function showPanelForAlarm(view: 'tasks' | 'calendar' | 'timer' = 'tasks', alarmKeys: string[] = []): void {
  const fresh = alarmKeys.length === 0 || alarmKeys.some((k) => !openedForAlarm.has(k));
  alarmKeys.forEach((k) => openedForAlarm.add(k));
  if (!fresh) return;
  const existing = getPanel();
  if (existing === null) {
    pendingView = view;
    createPanelWindow();
    armAlarmDismiss();
    return;
  }
  sendToPanel('panel:view', view);
  if (existing.isVisible()) return;
  showPanel();
  armAlarmDismiss();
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

/**
 * Show the panel on the CURRENT Space (macOS).
 *
 * macOS can leave the panel on no Space at all (seen after a full-screen app's
 * Space it was shown on went away): it "opens" and is drawn nowhere, while the
 * badge still shows. Re-setting the all-Spaces flag on the HIDDEN window does
 * not fix that; there is no Space for it to start from. So the flag is turned
 * off, the window shown (macOS then puts it on the Space you are looking at),
 * and the flag turned back on, so it follows you to other Spaces.
 * skipTransformProcessType: turning it off must not give Nudge a Dock icon.
 */
function showOnCurrentSpace(show: () => void): void {
  const p = getPanel();
  if (process.platform === 'win32' || p === null) {
    show();
    return;
  }
  p.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true });
  show();
  p.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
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
    // Windows: a tray popover must not sit in Alt+Tab, and must not be
    // minimised from its title bar — it has no taskbar button to come back from.
    ...(process.platform === 'win32'
      ? { minimizable: false, maximizable: false, fullscreenable: false, type: 'toolbar' }
      : {}),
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
    if (Date.now() - shownAt < BLUR_GRACE_MS) {
      // Windows: a double-click on the tray icon puts its second press inside
      // the grace, and no further blur ever comes. So look again once the
      // grace is over, and hide the panel if it is still up without focus.
      if (process.platform === 'win32') {
        setTimeout(() => {
          const p = getPanel();
          if (p && p.isVisible() && !p.isFocused() && !DEMO) {
            hiddenByBlurAt = Date.now();
            p.hide();
          }
        }, BLUR_GRACE_MS);
      }
      return;
    }
    if (DEMO) return; // demo mode: stays up so it can be filmed
    if (getPanel()?.isVisible()) {
      log('panel', 'lost focus — hidden');
      hiddenByBlurAt = Date.now();
    }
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
    const p = panel;
    if (inactive) {
      showOnCurrentSpace(() => p.showInactive());
      markShown();
      return;
    }
    showOnCurrentSpace(() => p.show());
    markShown();
    panel.focus();
    keepWidgetAbove();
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
