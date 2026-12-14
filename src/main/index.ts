/**
 * Main entry: a menu-bar-only app (no Dock icon). It owns the tray, the two
 * windows, and the IPC surface the renderers talk through.
 *
 * Task 1 wires the shell only — tray + windows + panel toggle + widget
 * click-through and drag. The poll loop, credentials, feed and reply handlers
 * are added by later tasks.
 */
import { app, ipcMain, Menu, nativeImage, Tray } from 'electron';
import {
  beginDrag,
  createWidgetWindow,
  endDrag,
  getWidget,
  sendToWidget,
  setClickThrough,
  setEdge,
} from './widget-window';
import { closePanel, createPanelWindow, getPanel, onPanelHidden, sendToPanel, togglePanel } from './panel-window';
import { credsStatus, loadCredentials, saveCredentials, updateInboxCreds } from './creds';
import { getLastFeed, onNotifs, pollNow, restartPollLoop, startPollLoop } from './poller';
import { getSettings, setSettings } from './settings';
import {
  ackTaskById,
  addTask,
  completeTaskById,
  deleteTaskById,
  extendTaskById,
  listTasks,
  onTaskDue,
  startTaskById,
  startTaskLoop,
} from './tasks';
import { postSlackReply } from './slack';
import { postClickupComment } from './clickup';
import type {
  AppSettings,
  ClickupInboxCreds,
  CredentialsInput,
  CredsSaveResult,
  ReplyResult,
  ReplyTarget,
  WidgetEdge,
} from '../shared/types';

// A single instance only: a second launch should focus the first, not run twice.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// No Dock icon — Pulse lives in the menu bar. LSUIElement in the packaged
// Info.plist does this for the built app; dock.hide covers the dev run.
if (process.platform === 'darwin') app.dock?.hide();

let tray: Tray | null = null;

/** Whether the pointer is over the badge, and whether the panel is open. */
let hovering = false;
let panelOpen = false;

/** Fake unread count for the "Test notification" tray action. */
let testCount = 0;

/**
 * The widget window is far larger than the visible badge, and transparent
 * everywhere else. Left solid it would eat clicks in that whole square, so it
 * ignores the mouse except while the pointer is over the badge or the panel is
 * open (so a click can reach the panel's own controls).
 */
function applyClickThrough(): void {
  setClickThrough(!(hovering || panelOpen));
}

function buildTray(): void {
  // An empty image + a menu-bar title avoids shipping an icon asset for the
  // scaffold; a real template icon arrives with the widget artwork (Task 8).
  try {
    tray = new Tray(nativeImage.createEmpty());
    if (process.platform === 'darwin') tray.setTitle('Pulse');
  } catch {
    // Some platforms reject an empty image; a real icon lands later.
    return;
  }
  tray.setToolTip('Pulse');
  tray.on('click', () => togglePanel());
  refreshTrayMenu();
}

function refreshTrayMenu(): void {
  if (tray === null) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Open Pulse', click: () => togglePanel() },
    { label: 'Check for updates now', click: () => void pollNow() },
    {
      label: 'Test notification',
      click: () => {
        testCount += 1;
        sendToWidget('widget:count', testCount);
        sendToWidget('widget:alert');
      },
    },
    { type: 'separator' },
    {
      label: 'Dock widget',
      submenu: (['left', 'right', 'top', 'bottom'] as WidgetEdge[]).map((edge) => ({
        label: edge[0].toUpperCase() + edge.slice(1),
        click: () => setEdge(edge),
      })),
    },
    { type: 'separator' },
    { label: 'Quit Pulse', role: 'quit' },
  ]);
  tray.setContextMenu(menu);
}

function registerIpc(): void {
  ipcMain.handle('creds:status', () => credsStatus());
  ipcMain.handle('creds:set', (_e, input: CredentialsInput): CredsSaveResult => {
    const result = saveCredentials(input);
    if (!result.ok) return { ok: false, missing: result.missing };
    // New credentials: re-resolve identities and start polling immediately.
    restartPollLoop();
    return { ok: true };
  });
  ipcMain.handle('creds:setInbox', (_e, inbox: Partial<ClickupInboxCreds>): CredsSaveResult => {
    const result = updateInboxCreds(inbox);
    if (result.ok) restartPollLoop();
    return result;
  });

  ipcMain.handle('feed:list', () => getLastFeed());
  ipcMain.handle('feed:pollNow', async () => {
    await pollNow();
    return getLastFeed();
  });
  ipcMain.handle('feed:reply', async (_e, target: ReplyTarget, text: string): Promise<ReplyResult> => {
    const creds = loadCredentials();
    if (creds === null) return { ok: false, error: 'Not configured' };
    try {
      if (target.kind === 'slack') await postSlackReply(creds.slackToken, target, text);
      else await postClickupComment(creds.clickupToken, target, text);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Reply failed' };
    }
  });

  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:set', (_e, patch: Partial<AppSettings>): AppSettings => {
    const next = setSettings(patch);
    sendToWidget('widget:settings', next);
    restartPollLoop(); // picks up a new poll interval
    return next;
  });

  ipcMain.handle('tasks:list', () => listTasks());
  ipcMain.handle('tasks:add', (_e, title: string, startAt: number | null, durationMs: number) =>
    addTask(title, startAt, durationMs),
  );
  ipcMain.handle('tasks:ack', (_e, id: string) => ackTaskById(id));
  ipcMain.handle('tasks:start', (_e, id: string, durationMs: number) => startTaskById(id, durationMs));
  ipcMain.handle('tasks:extend', (_e, id: string, durationMs: number) => extendTaskById(id, durationMs));
  ipcMain.handle('tasks:complete', (_e, id: string) => completeTaskById(id));
  ipcMain.handle('tasks:delete', (_e, id: string) => deleteTaskById(id));

  ipcMain.handle('panel:toggle', () => togglePanel());
  ipcMain.handle('panel:close', () => closePanel());

  ipcMain.on('widget:openPanel', () => {
    togglePanel();
  });
  ipcMain.on('widget:hover', (_e, isHovering: boolean) => {
    hovering = isHovering;
    applyClickThrough();
  });
  ipcMain.on('widget:dragStart', (_e, offsetX: number, offsetY: number) => beginDrag(offsetX, offsetY));
  ipcMain.on('widget:dragEnd', () => endDrag());
  ipcMain.handle('widget:setEdge', (_e, edge: WidgetEdge) => setEdge(edge));
}

app.whenReady().then(() => {
  registerIpc();
  const widget = createWidgetWindow();
  buildTray();
  applyClickThrough();

  // Push the saved sound/ring preferences to the widget once it has loaded.
  widget.webContents.once('did-finish-load', () => sendToWidget('widget:settings', getSettings()));

  // The single transport seam: every poll funnels through here. A WebSocket
  // could replace the timer without touching this.
  onNotifs((fresh, unread, reauth) => {
    sendToWidget('widget:count', unread);
    sendToPanel('panel:refresh');
    // Send the reauth state every poll (including all-false) so a transient
    // 401 that recovers clears the banner instead of leaving it stuck up.
    sendToPanel('panel:reauth', reauth);
    if (fresh.length > 0) sendToWidget('widget:alert');
  });

  // A due task reminder waves the badge and refreshes the panel's task list.
  onTaskDue(() => {
    // force: a task reminder always waves AND chimes, regardless of the feed
    // sound/ring settings — you explicitly asked to be reminded.
    sendToWidget('widget:alert', { force: true });
    sendToPanel('tasks:refresh');
  });

  // Start polling (no-op each tick until credentials exist) and the task loop.
  startPollLoop();
  startTaskLoop();

  // The panel can be shown before the widget decides it is hovered, so track
  // its open/closed state for the click-through calculation.
  onPanelHidden(() => {
    panelOpen = false;
    applyClickThrough();
  });
});

app.on('second-instance', () => {
  const panel = getPanel();
  if (panel) togglePanel();
  else createPanelWindow();
});

// Menu-bar app: closing all windows must NOT quit it. It lives in the tray.
app.on('window-all-closed', () => {
  // Intentionally empty.
});

// Keep the click-through state honest when the panel appears.
app.on('browser-window-focus', () => {
  const panel = getPanel();
  if (panel && panel.isVisible()) {
    panelOpen = true;
    applyClickThrough();
  }
});

// Guard against the widget being torn down unexpectedly during dev reloads.
app.on('will-quit', () => {
  getWidget()?.destroy();
});
