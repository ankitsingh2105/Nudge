/**
 * Calendar: reads the user's calendar and rings when a meeting is about to
 * start. Three ways in: Google sign-in (google-calendar.ts), this Mac's own
 * calendar accounts (mac-calendar.ts), or the calendar's private iCal (.ics)
 * address. Company accounts often have the last two switched off by an admin.
 *
 * The address is a secret — anyone holding it can read the calendar — so it is
 * stored through safeStorage like the tokens, never sent to a renderer and
 * never logged. The parsing, expansion and alarm rules live in
 * shared/calendar-core.ts; this file is the fetch, the store and the timers.
 *
 * The last good event list is kept on disk so meeting alarms still fire when
 * Pulse starts offline.
 */
import { readFile } from 'node:fs/promises';
import { app, dialog, Notification as ElectronNotification, safeStorage, shell } from 'electron';
import { JsonStore } from './store';
import { getSettings } from './settings';
import { openExternally } from './external';
import { log, logChange } from './log';
import { readMacCalendar } from './mac-calendar';
import { readGoogleCalendar, signInGoogle, type GoogleCreds } from './google-calendar';
import {
  ackMeeting,
  collectMeetingDue,
  emailFromFeedUrl,
  expandCalendar,
  isGooglePublicFeed,
  isRinging,
  normalizeFeedUrl,
  parseGoogleClientFile,
  parseIcs,
  startOfLocalDay,
} from '../shared/calendar-core';
import type { CalendarSaveResult, CalendarState, CalEvent, MeetingRing } from '../shared/types';

/** How often the feed is re-read. Google rebuilds it on request, so this is the staleness bound. */
const REFRESH_MS = 5 * 60_000;
/** Minimum gap between automatic attempts (opening the tab asks for one each time). */
const RETRY_GAP_MS = 60_000;
const TIMEOUT_MS = 30_000;
/** How far ahead the tab shows. */
const DAYS_AHEAD = 7;
const DAY = 86_400_000;

interface Persisted extends Record<string, unknown> {
  /** base64 of the safeStorage-encrypted feed address. */
  url?: string;
  /** Set when the events come from this Mac's calendar accounts, or from Google sign-in, instead of an address. */
  source?: 'mac' | 'google';
  /** base64 of the safeStorage-encrypted Google sign-in (client ID, client secret, refresh token). */
  google?: string;
  name?: string;
  events?: CalEvent[];
  fetchedAt?: number;
  rings?: Record<string, MeetingRing>;
}

let store: JsonStore<Persisted> | null = null;
function getStore(): JsonStore<Persisted> {
  if (store === null) store = new JsonStore<Persisted>('pulse-calendar');
  return store;
}

function encode(plain: string): string {
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(plain).toString('base64')
    : Buffer.from(plain, 'utf8').toString('base64');
}

/** The decrypted address, read from the Keychain once (the alarm loop asks every second). */
let cachedUrl: string | null | undefined;

function loadUrl(): string | null {
  if (cachedUrl !== undefined) return cachedUrl;
  const raw = getStore().get('url');
  if (!raw) {
    cachedUrl = null;
    return null;
  }
  try {
    cachedUrl = decode(raw);
  } catch {
    cachedUrl = null; // Keychain entry unreadable — treat as not connected.
  }
  return cachedUrl;
}

function decode(raw: string): string {
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.decryptString(Buffer.from(raw, 'base64'))
    : Buffer.from(raw, 'base64').toString('utf8');
}

/** The Google sign-in, decrypted once. Like the address, it never leaves the main process and is never logged. */
let cachedGoogle: GoogleCreds | null | undefined;

function loadGoogle(): GoogleCreds | null {
  if (cachedGoogle !== undefined) return cachedGoogle;
  cachedGoogle = null;
  const raw = getStore().get('google');
  if (raw) {
    try {
      const c = JSON.parse(decode(raw)) as Partial<GoogleCreds>;
      if (typeof c.clientId === 'string' && typeof c.clientSecret === 'string' && typeof c.refreshToken === 'string') {
        cachedGoogle = { clientId: c.clientId, clientSecret: c.clientSecret, refreshToken: c.refreshToken };
      }
    } catch {
      // Unreadable — treat as not signed in.
    }
  }
  return cachedGoogle;
}

function usesMac(): boolean {
  return getStore().get('source') === 'mac';
}

function sourceOf(): CalendarState['source'] {
  if (usesMac()) return 'mac';
  if (getStore().get('source') === 'google' && loadGoogle() !== null) return 'google';
  return loadUrl() !== null ? 'address' : null;
}

function window7(now: number): [number, number] {
  const from = startOfLocalDay(now);
  return [from, from + (DAYS_AHEAD + 1) * DAY];
}

let error: string | null = null;
let attemptedAt: number | null = null;
let inFlight: Promise<CalendarState> | null = null;

type StateListener = (state: CalendarState) => void;
let stateListener: StateListener | null = null;
export function onCalendar(fn: StateListener): void {
  stateListener = fn;
}

type DueListener = (due: CalEvent[]) => void;
let dueListener: DueListener | null = null;
export function onMeetingDue(fn: DueListener): void {
  dueListener = fn;
}

function leadMs(): number {
  return Math.max(0, getSettings().meetingLeadMin) * 60_000;
}

function getRings(): Record<string, MeetingRing> {
  return getStore().get('rings') ?? {};
}

/** Saved events from today on — yesterday's are dropped as the day rolls over. */
function getEvents(now: number): CalEvent[] {
  const events = getStore().get('events');
  if (!Array.isArray(events)) return [];
  const from = startOfLocalDay(now);
  return events.filter((ev) => Math.max(ev.endMs, ev.startMs + 1) > from);
}

export function getCalendar(): CalendarState {
  const now = Date.now();
  const source = sourceOf();
  const connected = source !== null;
  const events = connected ? getEvents(now) : [];
  const rings = getRings();
  const alarmsOn = getSettings().meetingAlarm;
  return {
    connected,
    source,
    name: getStore().get('name') ?? '',
    events,
    ringing: alarmsOn ? events.filter((ev) => isRinging(ev, rings, now, leadMs())).map((ev) => ev.id) : [],
    error,
    fetchedAt: getStore().get('fetchedAt') ?? null,
  };
}

function publish(): CalendarState {
  const state = getCalendar();
  stateListener?.(state);
  return state;
}

/** One honest line for a failed fetch — never the address itself. */
function describe(reason: string): string {
  if (/timeout|aborted/i.test(reason)) return 'the calendar did not answer in time';
  if (/fetch failed|ENOTFOUND|ECONN|network/i.test(reason)) return 'could not reach the calendar — check the connection';
  return reason;
}

/** Fetch and expand the feed. Throws with a user-readable message. */
async function readFeed(url: string, now: number): Promise<{ name: string; events: CalEvent[]; unsupportedRules: number }> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Nudge', Accept: 'text/calendar, text/plain' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404 || res.status === 403 || res.status === 401) {
    throw new Error('this calendar address was not accepted — it may have been reset, or it is not the secret address');
  }
  if (!res.ok) throw new Error(`the calendar answered ${res.status}`);
  const text = await res.text();
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) {
    throw new Error('that address did not return a calendar — paste the "secret address in iCal format"');
  }
  const cal = parseIcs(text);
  const from = startOfLocalDay(now);
  const { events, unsupportedRules } = expandCalendar(cal, from, from + (DAYS_AHEAD + 1) * DAY, {
    selfEmail: emailFromFeedUrl(url),
  });
  return { name: cal.name, events, unsupportedRules };
}

const ACCOUNT_KINDS = new Set(['caldav', 'exchange', 'icloud']);

/** Why macOS will not hand over the calendar, in words that say what to do. */
function accessProblem(access: string): string {
  if (access === 'notDetermined') return 'macOS has not been asked for calendar access yet — press retry and choose Allow Full Access';
  if (access === 'writeOnly') return 'Nudge can only add events, not read them — in System Settings → Privacy & Security → Calendars set Pulse to Full Access';
  return 'Nudge is not allowed to read this Mac\u2019s calendar — turn it on in System Settings → Privacy & Security → Calendars';
}

/** Read this Mac's calendar accounts. Throws with a user-readable message. */
async function readMac(now: number, ask: boolean): Promise<{ name: string; events: CalEvent[]; unsupportedRules: number; accounts: number }> {
  const from = startOfLocalDay(now);
  const read = await readMacCalendar(from, from + (DAYS_AHEAD + 1) * DAY, ask);
  if (read.access !== 'granted') throw new Error(accessProblem(read.access));
  const accounts = read.accounts.filter((a) => ACCOUNT_KINDS.has(a.kind));
  return {
    name: accounts.length > 0 ? accounts.map((a) => a.title).join(', ') : 'this Mac',
    events: read.events,
    unsupportedRules: 0,
    accounts: accounts.length,
  };
}

async function fetchOnce(ask: boolean): Promise<CalendarState> {
  const url = loadUrl();
  const source = sourceOf();
  if (source === null) return publish();
  const now = Date.now();
  attemptedAt = now;
  try {
    const google = loadGoogle();
    const { name, events, unsupportedRules } =
      source === 'google' && google !== null
        ? { ...(await readGoogleCalendar(google, ...window7(now))), unsupportedRules: 0 }
        : source === 'mac' || url === null
          ? await readMac(now, ask)
          : await readFeed(url, now);
    getStore().set('events', events);
    getStore().set('name', name);
    getStore().set('fetchedAt', now);
    error = null;
    const withLink = events.filter((ev) => ev.joinUrl !== null).length;
    const timed = events.filter((ev) => !ev.allDay).length;
    logChange(
      'calendar',
      `ok — ${events.length} events in the next ${DAYS_AHEAD} days (${timed} timed, ${withLink} with a call link)` +
        (unsupportedRules > 0 ? `; ${unsupportedRules} repeating events with a rule that could not be followed` : ''),
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    error = describe(reason);
    logChange('calendar', `failed — ${error}`);
  }
  return publish();
}

/**
 * Re-read the calendar. Without `force`, at most once per RETRY_GAP_MS.
 * `byUser` marks a press of refresh/retry: only then may macOS show its
 * permission prompt — never out of the blue from the background timer.
 */
export function refreshCalendar(force = false, byUser = false): Promise<CalendarState> {
  if (inFlight !== null) return inFlight;
  if (sourceOf() === null) return Promise.resolve(getCalendar());
  if (!force && attemptedAt !== null && Date.now() - attemptedAt < RETRY_GAP_MS) return Promise.resolve(getCalendar());
  inFlight = fetchOnce(byUser).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * Save a calendar address — but only once it has actually returned a calendar,
 * so a wrong paste is reported on the spot instead of sitting there empty.
 */
export async function setCalendarUrl(input: string): Promise<CalendarSaveResult> {
  const url = normalizeFeedUrl(input);
  if (url === null) return { ok: false, error: 'that is not an https address — copy the "secret address in iCal format"' };
  const now = Date.now();
  try {
    const { name, events } = await readFeed(url, now);
    const s = getStore();
    s.set('url', encode(url));
    s.delete('source');
    s.delete('google');
    cachedGoogle = null;
    cachedUrl = url;
    s.set('events', events);
    s.set('name', name);
    s.set('fetchedAt', now);
    s.set('rings', {});
    error = null;
    attemptedAt = now;
    log('calendar', `connected — ${events.length} events in the next ${DAYS_AHEAD} days`);
    return { ok: true, state: publish() };
  } catch (err) {
    const reason = describe(err instanceof Error ? err.message : String(err));
    // The commonest wrong paste: the public address sits right above the secret one.
    const publicOne = isGooglePublicFeed(url);
    log('calendar', `connect failed — ${publicOne ? 'the public address was pasted' : reason}`);
    return {
      ok: false,
      error: publicOne
        ? 'That is the PUBLIC address — it only works for a calendar shared with everyone. Copy the box right under it: "Secret address in iCal format". It shows as dots; press its copy icon.'
        : reason,
    };
  }
}

/**
 * Use this Mac's own calendar accounts. macOS asks the user for permission the
 * first time; nothing is saved unless it is given and an account is there.
 */
export async function connectMacCalendar(): Promise<CalendarSaveResult> {
  const now = Date.now();
  try {
    const { name, events, accounts } = await readMac(now, true);
    if (accounts === 0) {
      log('calendar', 'mac connect — permission given, but no calendar account is added to this Mac');
      return {
        ok: false,
        error:
          'Nudge can read this Mac\u2019s calendar now, but no account is added to it yet. Do step 1 — add your Google account under Internet Accounts with Calendars switched on — then press this again.',
      };
    }
    const s = getStore();
    s.delete('url');
    cachedUrl = null;
    s.delete('google');
    cachedGoogle = null;
    s.set('source', 'mac');
    s.set('events', events);
    s.set('name', name);
    s.set('fetchedAt', now);
    s.set('rings', {});
    error = null;
    attemptedAt = now;
    const withLink = events.filter((ev) => ev.joinUrl !== null).length;
    log('calendar', `connected to this Mac\u2019s calendar — ${accounts} account(s), ${events.length} events in the next ${DAYS_AHEAD} days (${withLink} with a call link)`);
    return { ok: true, state: publish() };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    log('calendar', `mac connect failed — ${reason}`);
    return { ok: false, error: reason };
  }
}

/**
 * Sign in with Google in the browser, using the user's own "Desktop app" OAuth
 * client. Nothing is saved unless the sign-in finishes and the calendar reads.
 */
export async function connectGoogleCalendar(clientIdIn: string, clientSecretIn: string): Promise<CalendarSaveResult> {
  const clientId = clientIdIn.trim();
  const clientSecret = clientSecretIn.trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    return { ok: false, error: 'that is not a client ID — it ends in .apps.googleusercontent.com' };
  }
  if (clientSecret === '') return { ok: false, error: 'paste the client secret too — it is shown next to the client ID' };
  try {
    log('calendar', 'google sign-in — opened the browser');
    const creds = await signInGoogle(clientId, clientSecret, openExternally);
    const now = Date.now();
    const { name, events } = await readGoogleCalendar(creds, ...window7(now));
    const s = getStore();
    s.delete('url');
    cachedUrl = null;
    s.set('google', encode(JSON.stringify(creds)));
    cachedGoogle = creds;
    s.set('source', 'google');
    s.set('events', events);
    s.set('name', name);
    s.set('fetchedAt', now);
    s.set('rings', {});
    error = null;
    attemptedAt = now;
    const withLink = events.filter((ev) => ev.joinUrl !== null).length;
    const timed = events.filter((ev) => !ev.allDay).length;
    log('calendar', `connected with Google sign-in — ${events.length} events in the next ${DAYS_AHEAD} days (${timed} timed, ${withLink} with a call link)`);
    return { ok: true, state: publish() };
  } catch (err) {
    const reason = describe(err instanceof Error ? err.message : String(err));
    log('calendar', `google sign-in failed — ${reason}`);
    return { ok: false, error: reason };
  }
}

/**
 * Sign in using the client file downloaded from Google Cloud. The user picks
 * the file in the Mac's own file dialog; Pulse reads the ID and secret out of
 * it, so neither has to be copied by hand. `picked: false` means they cancelled.
 */
export async function connectGoogleFromFile(): Promise<CalendarSaveResult | { ok: false; error: null }> {
  const pick = await dialog.showOpenDialog({
    title: 'Choose the client file downloaded from Google',
    message: 'Choose the client_secret_….json file you downloaded from Google Cloud',
    defaultPath: app.getPath('downloads'),
    filters: [{ name: 'Google client file', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (pick.canceled || pick.filePaths.length === 0) return { ok: false, error: null };
  let parsed: ReturnType<typeof parseGoogleClientFile>;
  try {
    parsed = parseGoogleClientFile(await readFile(pick.filePaths[0], 'utf8'));
  } catch {
    return { ok: false, error: 'could not read that file' };
  }
  if (!parsed.ok) {
    log('calendar', `google client file refused — ${parsed.error}`);
    return parsed;
  }
  return connectGoogleCalendar(parsed.clientId, parsed.clientSecret);
}

/** The two System Settings screens the Mac route needs. Fixed addresses — nothing from a renderer is opened. */
export function openMacSettings(which: 'accounts' | 'privacy'): void {
  void shell.openExternal(
    which === 'accounts'
      ? 'x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension'
      : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
  );
}

export function disconnectCalendar(): CalendarState {
  const s = getStore();
  s.delete('url');
  s.delete('source');
  s.delete('google');
  cachedGoogle = null;
  cachedUrl = null;
  s.delete('events');
  s.delete('name');
  s.delete('fetchedAt');
  s.delete('rings');
  error = null;
  attemptedAt = null;
  log('calendar', 'disconnected');
  return publish();
}

function findEvent(id: string): CalEvent | null {
  return getEvents(Date.now()).find((ev) => ev.id === id) ?? null;
}

/** Stop a meeting's alarm (joined, or "not now"). */
export function dismissMeeting(id: string): CalendarState {
  const ev = findEvent(id);
  if (ev !== null) getStore().set('rings', ackMeeting(getRings(), ev));
  return publish();
}

/** Open the meeting's call (or, with no call link, its calendar page) and stop its alarm. */
export function joinMeeting(id: string): CalendarState {
  const ev = findEvent(id);
  if (ev === null) return getCalendar();
  const target = ev.joinUrl ?? ev.openUrl;
  if (target !== null) openExternally(target);
  log('calendar', `opened a meeting (${ev.joinUrl !== null ? 'call link' : target !== null ? 'calendar page' : 'no link'})`);
  return dismissMeeting(id);
}

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The Mac notification for a ringing meeting; clicking it joins the call. */
function announce(ev: CalEvent, now: number): void {
  if (!ElectronNotification.isSupported()) return;
  const mins = Math.round((ev.startMs - now) / 60_000);
  const when = mins > 0 ? `starts in ${mins} min` : mins === 0 ? 'starting now' : `started ${-mins} min ago`;
  try {
    const note = new ElectronNotification({
      title: `📅 ${ev.title}`,
      body: `${clock(ev.startMs)} · ${when}${ev.joinUrl !== null ? ' — click to join' : ''}`,
      silent: false,
    });
    note.on('click', () => void joinMeeting(ev.id));
    note.show();
  } catch {
    // A missing notification centre must never break the loop.
  }
}

let ringTimer: NodeJS.Timeout | null = null;
let fetchTimer: NodeJS.Timeout | null = null;
/** What was ringing at the last tick, so the panel is told when a meeting stops. */
let lastRinging = '';

function tick(): void {
  if (sourceOf() === null) return;
  const now = Date.now();
  if (getSettings().meetingAlarm) {
    const { due, rings } = collectMeetingDue(getEvents(now), getRings(), now, leadMs());
    if (due.length > 0) {
      getStore().set('rings', rings);
      // Only the first ring raises a Mac notification; later ones just ring.
      for (const ev of due) if (rings[ev.id]?.nudges === 1) announce(ev, now);
      log('calendar', `meeting alarm — ${due.length} ringing`);
      dueListener?.(due);
    }
  }
  const ringing = getCalendar().ringing.join(',');
  if (ringing !== lastRinging) {
    lastRinging = ringing;
    publish();
  }
}

export function startCalendarLoop(): void {
  if (ringTimer !== null) clearInterval(ringTimer);
  if (fetchTimer !== null) clearInterval(fetchTimer);
  void refreshCalendar(true);
  fetchTimer = setInterval(() => void refreshCalendar(true), REFRESH_MS);
  // Every second, like the task loop: a meeting alarm that lands late is no alarm.
  ringTimer = setInterval(tick, 1000);
}
