/**
 * Main entry: a menu-bar-only app (no Dock icon). It owns the tray, the two
 * windows, the global hotkey and the IPC surface the renderers talk through.
 *
 * Because there is no Dock icon, "is Pulse even running?" has to be answerable
 * at a glance: launching it opens the panel, the tray shows an icon with the
 * unread count, and ⌥⌘P opens the panel from anywhere.
 */
import { DEMO, DEMO_ANSWER, demoCalendar, demoFeed, demoHistoryStatus, demoSearch, demoStatus } from './demo';
import { aiStatus, answerFromHits, setAi } from './ai';
import type { AnswerResult } from '../shared/answer-core';
import { addToHistory, historyStatus, maybeBackfillClickup, maybeBackfillSlack, searchHistory } from './history';
import { app, globalShortcut, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import {
  beginDrag,
  createWidgetWindow,
  endDrag,
  getWidget,
  sendToWidget,
  setClickThrough,
  setEdge,
} from './widget-window';
import {
  closePanel,
  getPanel,
  panelJustHid,
  sendToPanel,
  showPanel,
  showPanelForAlarm,
  showPanelOn,
  togglePanel,
} from './panel-window';
import { credsStatus, loadCredentials, saveCredentials, updateInboxCreds } from './creds';
import {
  getLastFeed,
  getSlackAuth,
  getClickupAuth,
  getStatus,
  markAllSeen,
  onNotifs,
  onStatus,
  pollNow,
  reschedulePollLoop,
  restartPollLoop,
  startPollLoop,
} from './poller';
import { getSettings, setSettings } from './settings';
import {
  ackTaskById,
  addTask,
  completeTaskById,
  deleteTaskById,
  editTaskById,
  extendTaskById,
  listTasks,
  onTaskDue,
  snoozeTaskById,
  startTaskById,
  startTaskLoop,
} from './tasks';
import {
  getStopwatch,
  lapStopwatch,
  onStopwatch,
  pauseStopwatch,
  resetStopwatch,
  startStopwatch,
} from './stopwatch';
import {
  addCountdown,
  dismissCountdown,
  getCountdown,
  onCountdown,
  pauseCountdown,
  resetCountdown,
  setCountdown,
  startCountdown,
  startCountdownLoop,
  stopCountdownLoop,
} from './countdown';
import { elapsed, formatClock } from '../shared/stopwatch-core';
import { remaining } from '../shared/countdown-core';
import { getTrending, onTrending, refreshTrending, startTrendingLoop } from './trending';
import { getNews, onNews, onNewsReady, refreshNews, startNewsLoop } from './news';
import {
  disconnectCalendar,
  dismissMeeting,
  getCalendar,
  joinMeeting,
  onCalendar,
  onMeetingDue,
  refreshCalendar,
  setCalendarUrl,
  startCalendarLoop,
  connectGoogleCalendar,
  connectGoogleFromFile,
  connectMacCalendar,
  openMacSettings,
} from './calendar';
import { onTrendingReminder, startReminderLoop } from './reminders';
import { TRENDING_SOURCES } from '../shared/types';
import { ALERT_KINDS, feedAlert, SAYS, VIEW_FOR, type AlertKind } from '../shared/widget-says';
import { addArtifactLink, deleteArtifactLink, editArtifactLink, listArtifacts } from './artifacts';
import { postSlackReply } from './slack';
import { postClickupComment } from './clickup';
import { openExternally } from './external';
import { log, logPath } from './log';
import type {
  AppSettings,
  AppStatus,
  ClickupInboxCreds,
  CredentialsInput,
  CredsSaveResult,
  ReplyResult,
  ReplyTarget,
  TaskEdit,
  TrendingSource,
  WidgetEdge,
} from '../shared/types';

/** Opens the panel from anywhere, even when the badge is hidden behind a window. */
// The Command key only exists on a Mac, so Windows gets its own combination
// (not the Windows key: the shell keeps Win+Alt shortcuts for itself).
const HOTKEY = process.platform === 'darwin' ? 'Alt+Command+P' : 'Ctrl+Alt+P';
/** The same shortcut as it is written for the user. */
const HOTKEY_LABEL = process.platform === 'darwin' ? '⌥⌘P' : 'Ctrl+Alt+P';

// A single instance only: a second launch should focus the first, not run twice.
// The result is kept because quit() does not stop this file from running: on
// Windows the losing process still reaches whenReady, and without the check
// there it would put up a second badge and a ghost tray icon before it exits.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

// No Dock icon — Pulse lives in the menu bar. LSUIElement in the packaged
// Info.plist does this for the built app; dock.hide covers the dev run.
if (process.platform === 'darwin') app.dock?.hide();

// Windows only shows a toast (with the right name and icon, and keeps it in the
// notification centre) when this id matches the Start-menu shortcut the
// installer made — which carries build.appId from package.json. Keep the two
// identical. A dev run has no shortcut, so it uses the program's own path.
if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'ai.digistay.pulse' : process.execPath);

let tray: Tray | null = null;

/** Whether the pointer is over the badge itself. */
let hovering = false;

/**
 * The widget window is far larger than the visible badge, transparent
 * everywhere else, and floats ABOVE the panel. So it must ignore the mouse
 * unless the pointer is on the badge — and that holds while the panel is open
 * too: the panel opens right beside the badge, so the window's invisible
 * margin lies over the panel's edge (its "add" button and gear, with the badge
 * docked top-right) and would swallow every click there.
 */
function applyClickThrough(): void {
  setClickThrough(!hovering);
}

/**
 * The menu-bar icon: the widget's blob, drawn in code so no asset ships. Same
 * shapes as CREATURE in widget/badge.ts (a 100-unit grid): a rounded block
 * with two eye holes. It is a template image (alpha only), so macOS tints it
 * for a light or dark menu bar.
 */
const BLOB_BODY: Array<[number, number, number, number]> = [
  [28, 24, 44, 10],
  [20, 34, 60, 38],
  [28, 72, 44, 8],
];
const BLOB_EYES: Array<[number, number, number, number]> = [
  [34, 44, 9, 14],
  [57, 44, 9, 14],
];

/** The bot's default green (COLORS.green.bot), as the Windows tray icon's colour. */
const TRAY_RGB = [0x22, 0xc5, 0x5e] as const;

function trayIcon(): Electron.NativeImage {
  // Windows does not tint template images: an alpha-only bitmap is drawn as a
  // black shape, which cannot be seen on a dark taskbar. So there the blob is
  // painted in its own colour, at the size the Windows tray slot really is.
  const win = process.platform === 'win32';
  const size = win ? 32 : 36; // 16px @2x on Windows, 18pt @2x on macOS
  const pixels = Buffer.alloc(size * size * 4);
  const inside = (u: number, v: number, rects: Array<[number, number, number, number]>): boolean =>
    rects.some(([x, y, w, h]) => u >= x && u < x + w && v >= y && v < y + h);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // 4x4 samples per pixel, so edges are crisp but not jagged.
      let hits = 0;
      for (let sy = 0; sy < 4; sy += 1) {
        for (let sx = 0; sx < 4; sx += 1) {
          const u = ((x + (sx + 0.5) / 4) / size) * 100;
          const v = ((y + (sy + 0.5) / 4) / size) * 100 + 2; // +2 centres the blob vertically
          if (inside(u, v, BLOB_BODY) && !inside(u, v, BLOB_EYES)) hits += 1;
        }
      }
      const alpha = Math.round((hits / 16) * 255);
      const at = (y * size + x) * 4;
      if (win) {
        // The bitmap is BGRA with the colour already multiplied by the alpha.
        pixels[at] = Math.round((TRAY_RGB[2] * alpha) / 255);
        pixels[at + 1] = Math.round((TRAY_RGB[1] * alpha) / 255);
        pixels[at + 2] = Math.round((TRAY_RGB[0] * alpha) / 255);
      }
      pixels[at + 3] = alpha; // on macOS BGR stay 0 (black)
    }
  }
  const image = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
  if (!win) image.setTemplateImage(true);
  return image;
}

function buildTray(): void {
  try {
    tray = new Tray(trayIcon());
  } catch {
    // An unusable image must not stop the app; fall back to a text item.
    try {
      tray = new Tray(nativeImage.createEmpty());
      tray.setTitle('Nudge');
    } catch {
      return;
    }
  }
  tray.setToolTip(`Nudge — ${HOTKEY_LABEL} to open`);
  tray.on('click', () => togglePanel());
  refreshTrayMenu();
}

/** When the badge last opened or closed the panel, and how soon a second click counts as the same one. */
let lastBadgeClickAt = 0;
const DOUBLE_CLICK_MS = 400;

/** The tab the next click on the badge should open: set by an alert, used once, stale after ten minutes. */
let alertTab: { view: string; at: number } | null = null;
const ALERT_TAB_MS = 10 * 60_000;

/**
 * Tell the widget about an alert. It shows the line next to the badge and moves
 * the way it does for an alarm. Meetings, tasks and the trending reminder also
 * sound the alarm whatever the sound setting says — you asked to be reminded;
 * a new Slack/ClickUp item honours the sound and ring-on-new settings.
 */
function announce(kind: AlertKind, text: string = SAYS[kind], view: string = VIEW_FOR[kind]): void {
  alertTab = { view, at: Date.now() };
  if (kind === 'slack' || kind === 'clickup') sendToWidget('widget:alert', { text });
  else sendToWidget('widget:alarm', text);
  log('widget', `said: ${text}`);
}

/** The unread count the tray last showed, so the clocks can redraw the title without a poll. */
let trayUnread = 0;

/**
 * The time the menu bar shows, and how long until it next changes. A running
 * countdown wins over a running stopwatch: it is the one with a deadline.
 */
function trayClock(now: number): { text: string; tip: string; nextMs: number } | null {
  const cd = getCountdown();
  if (cd.running) {
    // Rounded up to the second, as the panel shows it.
    const left = remaining(cd, now);
    const time = formatClock(Math.ceil(left / 1000) * 1000);
    return { text: `↓${time}`, tip: `Timer ${time}`, nextMs: left % 1000 || 1000 };
  }
  const sw = getStopwatch();
  if (sw.running) {
    const time = formatClock(elapsed(sw, now));
    return { text: time, tip: `Stopwatch ${time}`, nextMs: 1000 - (elapsed(sw, now) % 1000) };
  }
  return null;
}

/** The one once-a-second timer behind the menu-bar clock. Off when neither clock runs. */
let trayTick: NodeJS.Timeout | null = null;
function stopTrayTick(): void {
  if (trayTick !== null) clearTimeout(trayTick);
  trayTick = null;
}

/**
 * Draw the tray text: the unread count, and the countdown's or the stopwatch's
 * time while one is running. Called with a count by the poller, and with none
 * by the clocks. Each draw aims the timer just past the next whole second, so
 * the menu bar never shows a stale one.
 */
function setTrayCount(unread: number = trayUnread): void {
  trayUnread = unread;
  stopTrayTick();
  const clock = trayClock(Date.now());
  if (clock !== null) trayTick = setTimeout(() => setTrayCount(), clock.nextMs + 5);
  if (tray === null) return;
  // Windows has no text beside a tray icon, so the count goes in the tooltip.
  if (process.platform === 'win32') {
    const base =
      unread > 0 ? `Nudge — ${unread > 99 ? '99+' : unread} unread (${HOTKEY_LABEL})` : `Nudge — ${HOTKEY_LABEL} to open`;
    tray.setToolTip(clock !== null ? `${base}\n${clock.tip}` : base);
    return;
  }
  if (process.platform !== 'darwin') return;
  const count = unread > 0 ? ` ${unread > 99 ? '99+' : unread}` : '';
  if (clock === null) tray.setTitle(count);
  // Fixed-width digits, so the icons beside it do not shift every second.
  else tray.setTitle(count === '' ? ` ${clock.text}` : `${count} · ${clock.text}`, { fontType: 'monospacedDigit' });
}

function refreshTrayMenu(): void {
  if (tray === null) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Open Nudge', accelerator: HOTKEY, click: () => showPanel() },
    { label: 'Check for updates now', click: () => void pollNow(true) },
    {
      label: 'Test alarm',
      click: () => {
        showPanelForAlarm();
        sendToWidget('widget:alarm', 'hi! this is a test alarm');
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
    { label: 'Show log file', click: () => shell.showItemInFolder(logPath()) },
    { type: 'separator' },
    { label: 'Quit Nudge', role: 'quit' },
  ]);
  tray.setContextMenu(menu);
}

/** Registering a login item only makes sense for the installed app, not `npm run dev`. */
function applyLaunchAtLogin(enabled: boolean): void {
  if (!app.isPackaged) return;
  try {
    // Windows cannot say afterwards whether it was started at sign-in, so its
    // login entry carries a marker the start-up code looks for.
    app.setLoginItemSettings(
      process.platform === 'win32' ? { openAtLogin: enabled, args: ['--hidden'] } : { openAtLogin: enabled },
    );
  } catch (err) {
    log('app', `could not set launch-at-login: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function registerIpc(): void {
  ipcMain.handle('creds:status', () => (DEMO ? { ...credsStatus(), configured: true } : credsStatus()));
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

  ipcMain.handle('history:search', (_e, query: string) =>
    DEMO ? demoSearch(String(query ?? '')) : searchHistory(String(query ?? '')),
  );
  ipcMain.handle('history:status', () => (DEMO ? demoHistoryStatus() : historyStatus()));
  // The written answer: main re-runs the search itself, so only a question crosses from the panel.
  ipcMain.handle('history:answer', async (_e, query: string): Promise<AnswerResult> => {
    if (DEMO) return { ok: true, text: DEMO_ANSWER };
    const result = await searchHistory(String(query ?? ''));
    return answerFromHits(String(query ?? ''), result.hits, result.latest);
  });
  ipcMain.handle('ai:status', () => (DEMO ? { ...aiStatus(), hasKey: true } : aiStatus()));
  ipcMain.handle('ai:set', (_e, input: Parameters<typeof setAi>[0]) => setAi(input ?? {}));
  ipcMain.handle('feed:list', () => (DEMO ? demoFeed() : getLastFeed()));
  ipcMain.handle('feed:pollNow', async () => {
    if (DEMO) return demoFeed();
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

  ipcMain.handle('status:get', (): AppStatus => (DEMO ? demoStatus() : getStatus()));
  // A real, un-throttled check of every source — "did my token work?".
  ipcMain.handle('status:check', async (): Promise<AppStatus> => {
    await pollNow(true);
    return getStatus();
  });

  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:set', (_e, patch: Partial<AppSettings>): AppSettings => {
    const next = setSettings(patch);
    sendToWidget('widget:settings', next);
    if (patch.pollSeconds !== undefined) reschedulePollLoop();
    // A channel muted or unmuted: rebuild the feed now, not at the next poll.
    if (patch.mutedSlackChannels !== undefined) void pollNow();
    if (patch.launchAtLogin !== undefined) applyLaunchAtLogin(next.launchAtLogin);
    return next;
  });

  ipcMain.handle('tasks:list', () => listTasks());
  ipcMain.handle('tasks:add', (_e, title: string, startAt: number | null, durationMs: number) =>
    addTask(title, startAt, durationMs),
  );
  ipcMain.handle('tasks:ack', (_e, id: string) => ackTaskById(id));
  ipcMain.handle('tasks:snooze', (_e, id: string, ms: number) => snoozeTaskById(id, ms));
  ipcMain.handle('tasks:start', (_e, id: string, durationMs: number) => startTaskById(id, durationMs));
  ipcMain.handle('tasks:extend', (_e, id: string, durationMs: number) => extendTaskById(id, durationMs));
  ipcMain.handle('tasks:edit', (_e, id: string, edit: TaskEdit) => editTaskById(id, edit));
  ipcMain.handle('tasks:complete', (_e, id: string) => completeTaskById(id));
  ipcMain.handle('tasks:delete', (_e, id: string) => deleteTaskById(id));

  ipcMain.handle('stopwatch:get', () => getStopwatch());
  ipcMain.handle('stopwatch:start', () => startStopwatch());
  ipcMain.handle('stopwatch:pause', () => pauseStopwatch());
  ipcMain.handle('stopwatch:reset', () => resetStopwatch());
  ipcMain.handle('stopwatch:lap', () => lapStopwatch());

  ipcMain.handle('countdown:get', () => getCountdown());
  ipcMain.handle('countdown:set', (_e, durationMs: number, label: string) => setCountdown(durationMs, label));
  ipcMain.handle('countdown:start', () => startCountdown());
  ipcMain.handle('countdown:pause', () => pauseCountdown());
  ipcMain.handle('countdown:reset', () => resetCountdown());
  ipcMain.handle('countdown:add', (_e, ms: number) => addCountdown(ms));
  ipcMain.handle('countdown:dismiss', () => dismissCountdown());

  ipcMain.handle('trending:get', (_e, source: TrendingSource) => getTrending(source));
  // Opening the tab refreshes only when today's list is due; the button forces it.
  ipcMain.handle('trending:refresh', (_e, source: TrendingSource, force: boolean) => refreshTrending(source, force === true));

  ipcMain.handle('news:get', () => getNews());
  // Opening the tab builds only when today's briefing is missing; the button forces it.
  ipcMain.handle('news:refresh', (_e, force: boolean) => refreshNews(force === true));

  ipcMain.handle('artifacts:list', () => listArtifacts());
  ipcMain.handle('artifacts:add', (_e, title: string, link: string) => addArtifactLink(title, link));
  ipcMain.handle('artifacts:edit', (_e, id: string, title: string, link: string) => editArtifactLink(id, title, link));
  ipcMain.handle('artifacts:delete', (_e, id: string) => deleteArtifactLink(id));

  ipcMain.handle('calendar:get', () => (DEMO ? demoCalendar() : getCalendar()));
  ipcMain.handle('calendar:refresh', (_e, force: boolean) =>
    DEMO ? demoCalendar() : refreshCalendar(force === true, force === true),
  );
  ipcMain.handle('calendar:signInGoogleFromFile', () => connectGoogleFromFile());
  ipcMain.handle('calendar:useMac', () =>
    process.platform === 'darwin' ? connectMacCalendar() : { ok: false, error: 'This option is only available on a Mac.' },
  );
  ipcMain.handle('calendar:signInGoogle', (_e, clientId: string, clientSecret: string) =>
    connectGoogleCalendar(String(clientId ?? ''), String(clientSecret ?? '')),
  );
  ipcMain.handle('calendar:openMacSettings', (_e, which: string) => {
    if (process.platform === 'darwin') openMacSettings(which === 'privacy' ? 'privacy' : 'accounts');
  });
  ipcMain.handle('calendar:setUrl', (_e, url: string) => setCalendarUrl(String(url ?? '')));
  ipcMain.handle('calendar:disconnect', () => disconnectCalendar());
  ipcMain.handle('calendar:join', (_e, id: string) => joinMeeting(id));
  ipcMain.handle('calendar:dismiss', (_e, id: string) => dismissMeeting(id));

  ipcMain.handle('panel:toggle', () => togglePanel());
  ipcMain.handle('panel:close', () => closePanel());
  ipcMain.handle('app:openExternal', (_e, url: string) => openExternally(url));
  ipcMain.handle('app:info', () => ({
    packaged: app.isPackaged,
    version: app.getVersion(),
    hotkey: HOTKEY_LABEL,
    platform: process.platform,
  }));

  ipcMain.on('widget:openPanel', () => {
    // A double-click is one request: the second click must not shut the
    // panel the first one just opened.
    const now = Date.now();
    // Windows: pressing the badge can take focus from the panel, which hides
    // it before this click arrives. That click meant "close" and the panel is
    // already closed. Checked first, so it does not arm the double-click guard.
    if (panelJustHid()) return;
    if (now - lastBadgeClickAt < DOUBLE_CLICK_MS) return;
    lastBadgeClickAt = now;
    const open = getPanel()?.isVisible() === true;
    // Right after an alert, the click answers it: open on the tab it was about.
    const tab = !open && alertTab !== null && Date.now() - alertTab.at < ALERT_TAB_MS ? alertTab.view : null;
    alertTab = null;
    log('widget', `badge clicked — panel was ${open ? 'open, closing' : tab !== null ? `closed, opening on ${tab}` : 'closed, opening'}`);
    if (tab !== null) showPanelOn(tab);
    else togglePanel();
  });
  // "Show me what each alert looks like" — runs the same code a real alert does.
  ipcMain.handle('widget:demo', (_e, kind: string) => {
    if (ALERT_KINDS.includes(kind as AlertKind)) announce(kind as AlertKind);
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
  // The second copy of the app is on its way out: it must not start anything.
  if (!gotLock) return;
  log('app', `start v${app.getVersion()} packaged=${app.isPackaged}`);
  registerIpc();
  const widget = createWidgetWindow();
  buildTray();
  applyClickThrough();

  if (!globalShortcut.register(HOTKEY, () => showPanel())) {
    log('app', `hotkey ${HOTKEY} is taken by another app`);
  }

  // Push the saved sound/ring preferences to the widget once it has loaded.
  widget.webContents.once('did-finish-load', () => sendToWidget('widget:settings', getSettings()));

  // The single transport seam: every poll funnels through here. A WebSocket
  // could replace the timer without touching this.
  onNotifs((fresh, unread, reauth) => {
    // Smart search: keep everything seen, and start the one-time backfill.
    if (!DEMO) {
      addToHistory(getLastFeed());
      const slack = getSlackAuth();
      if (slack !== null) maybeBackfillSlack(slack.token, slack.self);
      const clickup = getClickupAuth();
      if (clickup !== null) maybeBackfillClickup(clickup.token, clickup.selfId, clickup.teamIds);
    }
    sendToWidget('widget:count', unread);
    setTrayCount(unread);
    sendToPanel('panel:refresh');
    // Send the reauth state every poll (including all-false) so a transient
    // 401 that recovers clears the banner instead of leaving it stuck up.
    sendToPanel('panel:reauth', reauth);
    const alert = feedAlert(fresh.map((n) => n.source));
    if (alert !== null) announce(alert.view === VIEW_FOR.slack ? 'slack' : 'clickup', alert.text, alert.view);
  });
  onStatus((status) => sendToPanel('panel:status', DEMO ? demoStatus() : status));

  // A due task is an ALARM: the panel comes on screen on the Tasks tab (without
  // stealing focus) and the widget rings — regardless of the feed sound/ring
  // settings, because you explicitly asked to be reminded.
  onTaskDue((due) => {
    showPanelForAlarm('tasks', due.map((d) => `task:${d.task.id}:${d.type}`));
    announce('task');
    sendToPanel('tasks:refresh');
  });

  // Start polling (no-op each tick until credentials exist) and the task loop.
  startPollLoop();
  startTaskLoop();
  // The stopwatch and the countdown: the panel hears every change, and the menu
  // bar shows the time once a second while one runs (one left running picks up
  // where it was).
  onStopwatch((state) => {
    sendToPanel('stopwatch:changed', state);
    setTrayCount();
  });
  // A finished countdown is an alarm like a due task: the panel comes up on the
  // Timer tab (once), and the widget rings and says why (each time).
  onCountdown({
    change: (state) => {
      sendToPanel('countdown:changed', state);
      setTrayCount();
    },
    ring: (state, text) => {
      showPanelForAlarm('timer', [`timer:${state.firedAt}`]);
      announce('task', text, 'timer');
    },
    open: () => showPanelOn('timer'),
  });
  // Started once the widget can hear it (or after 3s regardless): a countdown
  // that ran out while the app was shut rings straight away, and an alarm sent
  // to a widget that is still loading would be lost.
  let countdownStarted = false;
  const beginCountdown = (): void => {
    if (countdownStarted) return;
    countdownStarted = true;
    startCountdownLoop();
  };
  widget.webContents.once('did-finish-load', beginCountdown);
  setTimeout(beginCountdown, 3000);
  setTrayCount();
  onTrending((source, state) => sendToPanel('trending:state', source, state));
  startTrendingLoop();

  // A meeting about to start is an alarm too: the panel comes up on the
  // Calendar tab with the join button, and the widget rings.
  onCalendar((state) => sendToPanel('calendar:state', DEMO ? demoCalendar() : state));
  onMeetingDue((due) => {
    showPanelForAlarm('calendar', due.map((ev) => `meet:${ev.id}:${ev.startMs}`));
    announce('meeting');
  });
  startCalendarLoop();

  // 10:00 and 11:00 every day: fetch today's lists and ring like an alarm. The
  // panel stays shut — the widget says why, and a click on it opens the tab.
  onTrendingReminder(() => {
    for (const source of TRENDING_SOURCES) void refreshTrending(source, true);
    announce('trending');
  });
  startReminderLoop();

  // The AI-news briefing: built once a day and at each time set in settings.
  // A scheduled build that finished rings like the trending reminder — the
  // panel stays shut, and a click on the widget opens the news tab.
  onNews((state) => sendToPanel('news:state', state));
  onNewsReady(() => announce('news'));
  startNewsLoop();
  applyLaunchAtLogin(getSettings().launchAtLogin);

  // Launched by hand → show the panel, so starting Pulse visibly does something.
  // (Started silently at login → stay in the menu bar.)
  // macOS reports a login start itself; Windows is told by the marker that
  // applyLaunchAtLogin puts on its login entry.
  let atLogin = process.platform === 'win32' && process.argv.includes('--hidden');
  if (process.platform === 'darwin') {
    try {
      atLogin = app.getLoginItemSettings().wasOpenedAtLogin === true;
    } catch {
      atLogin = false;
    }
  }
  if (!atLogin) showPanel();
});

app.on('second-instance', () => {
  log('app', 'launched again — showing the panel');
  showPanel();
});

// Opening Pulse from Spotlight, Launchpad or Finder while it is already running
// arrives here on macOS, not as a second instance. Without this nothing opened.
app.on('activate', () => {
  if (!app.isReady()) return;
  log('app', 'opened again while running — showing the panel');
  showPanel();
});

// Menu-bar app: closing all windows must NOT quit it. It lives in the tray.
app.on('window-all-closed', () => {
  // Intentionally empty.
});

// Focusing the panel means you have looked at it: clear the unread count.
app.on('browser-window-focus', () => {
  const panel = getPanel();
  if (panel && panel.isVisible()) markAllSeen();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopTrayTick();
  stopCountdownLoop();
  // Guard against the widget being torn down unexpectedly during dev reloads.
  getWidget()?.destroy();
});
