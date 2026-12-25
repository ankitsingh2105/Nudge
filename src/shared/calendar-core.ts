/**
 * Calendar logic, pure and Electron-free so it is unit tested directly.
 *
 * Pulse reads a calendar as an iCalendar (.ics) feed — for Google Calendar, the
 * "secret address in iCal format". That needs no Google sign-in and no Google
 * Cloud app; the cost is that the feed is the raw calendar, so this file does
 * what a calendar client does: parse the text, expand repeating events into
 * the occurrences that fall inside a window, drop the cancelled and declined
 * ones, and find the video-call link.
 *
 * Three parts: the parser (parseIcs), the expansion (expandCalendar) and the
 * meeting-alarm lifecycle (collectMeetingDue). The fetch, the store and the
 * timer live in main/calendar.ts.
 */
import type { CalEvent, MeetingRing } from './types';

const DAY = 86_400_000;

// ---------------------------------------------------------------- parsing ---

/** A date or date-time exactly as the feed wrote it, before any zone maths. */
export interface IcsTime {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  /** Written with a trailing Z. */
  utc: boolean;
  /** A whole day (VALUE=DATE) — an all-day event. */
  date: boolean;
  tzid: string | null;
}

export interface IcsEvent {
  uid: string;
  summary: string;
  location: string;
  description: string;
  url: string;
  /** Google's own field for the Meet link. */
  conference: string;
  status: string;
  start: IcsTime;
  end: IcsTime | null;
  durationMs: number | null;
  rrule: string | null;
  exdates: IcsTime[];
  rdates: IcsTime[];
  /** Set on a single edited occurrence of a repeating event. */
  recurrenceId: IcsTime | null;
  attendees: { email: string; partstat: string }[];
}

export interface IcsCalendar {
  name: string;
  timezone: string | null;
  events: IcsEvent[];
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** Split one content line into name, parameters and value (a quoted parameter may hold ':' or ';'). */
function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ':' && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const parts: string[] = [];
  let cur = '';
  inQuote = false;
  for (const ch of head) {
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ';' && !inQuote) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  for (const part of parts.slice(1)) {
    const eq = part.indexOf('=');
    if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
  }
  return { name: parts[0].toUpperCase(), params, value: line.slice(colon + 1) };
}

function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_m, ch: string) => (ch === 'n' || ch === 'N' ? '\n' : ch));
}

function parseTime(value: string, params: Record<string, string>): IcsTime | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (m === null) return null;
  const date = m[4] === undefined;
  return {
    y: Number(m[1]),
    mo: Number(m[2]),
    d: Number(m[3]),
    h: date ? 0 : Number(m[4]),
    mi: date ? 0 : Number(m[5]),
    s: date ? 0 : Number(m[6]),
    utc: m[7] === 'Z',
    date,
    tzid: params.TZID ?? null,
  };
}

/** `P1DT2H30M`, `PT45M`, `P2W` → milliseconds. */
function parseDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (m === null) return null;
  const n = (i: number) => Number(m[i] ?? 0);
  const ms = n(2) * 7 * DAY + n(3) * DAY + n(4) * 3_600_000 + n(5) * 60_000 + n(6) * 1000;
  return m[1] === '-' ? -ms : ms;
}

export function parseIcs(text: string): IcsCalendar {
  // Unfold: a line starting with a space or tab continues the one before it.
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const cal: IcsCalendar = { name: '', timezone: null, events: [] };
  const stack: string[] = [];
  let ev: Partial<IcsEvent> | null = null;

  for (const raw of lines) {
    if (raw === '') continue;
    const prop = parseLine(raw);
    if (prop === null) continue;
    const { name, params, value } = prop;

    if (name === 'BEGIN') {
      stack.push(value.toUpperCase());
      if (value.toUpperCase() === 'VEVENT') {
        ev = { exdates: [], rdates: [], attendees: [] };
      }
      continue;
    }
    if (name === 'END') {
      const closed = stack.pop();
      if (closed === 'VEVENT' && ev !== null) {
        if (ev.uid && ev.start) {
          cal.events.push({
            uid: ev.uid,
            summary: ev.summary ?? '',
            location: ev.location ?? '',
            description: ev.description ?? '',
            url: ev.url ?? '',
            conference: ev.conference ?? '',
            status: ev.status ?? '',
            start: ev.start,
            end: ev.end ?? null,
            durationMs: ev.durationMs ?? null,
            rrule: ev.rrule ?? null,
            exdates: ev.exdates ?? [],
            rdates: ev.rdates ?? [],
            recurrenceId: ev.recurrenceId ?? null,
            attendees: ev.attendees ?? [],
          });
        }
        ev = null;
      }
      continue;
    }

    const scope = stack[stack.length - 1];
    if (scope === 'VCALENDAR') {
      if (name === 'X-WR-CALNAME') cal.name = unescapeText(value);
      else if (name === 'X-WR-TIMEZONE') cal.timezone = value.trim();
      continue;
    }
    // Only the event's own lines: a reminder (VALARM) inside it has its own DESCRIPTION.
    if (scope !== 'VEVENT' || ev === null) continue;

    const times = (): IcsTime[] =>
      value
        .split(',')
        .map((v) => parseTime(v, params))
        .filter((t): t is IcsTime => t !== null);

    switch (name) {
      case 'UID':
        ev.uid = value.trim();
        break;
      case 'SUMMARY':
        ev.summary = unescapeText(value).trim();
        break;
      case 'LOCATION':
        ev.location = unescapeText(value).trim();
        break;
      case 'DESCRIPTION':
        ev.description = unescapeText(value);
        break;
      case 'URL':
        ev.url = value.trim();
        break;
      case 'X-GOOGLE-CONFERENCE':
        ev.conference = value.trim();
        break;
      case 'STATUS':
        ev.status = value.trim().toUpperCase();
        break;
      case 'DTSTART':
        ev.start = parseTime(value, params) ?? undefined;
        break;
      case 'DTEND':
        ev.end = parseTime(value, params);
        break;
      case 'DURATION':
        ev.durationMs = parseDuration(value);
        break;
      case 'RRULE':
        ev.rrule = value.trim();
        break;
      case 'EXDATE':
        ev.exdates = [...(ev.exdates ?? []), ...times()];
        break;
      case 'RDATE':
        ev.rdates = [...(ev.rdates ?? []), ...times()];
        break;
      case 'RECURRENCE-ID':
        ev.recurrenceId = parseTime(value, params);
        break;
      case 'ATTENDEE':
        ev.attendees = [
          ...(ev.attendees ?? []),
          { email: value.replace(/^mailto:/i, '').trim().toLowerCase(), partstat: (params.PARTSTAT ?? '').toUpperCase() },
        ];
        break;
      default:
        break;
    }
  }
  return cal;
}

// ------------------------------------------------------------- time zones ---

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(tz: string): Intl.DateTimeFormat | null {
  const cached = formatters.get(tz);
  if (cached !== undefined) return cached;
  let made: Intl.DateTimeFormat | null;
  try {
    made = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch {
    made = null; // not a zone this machine knows (e.g. a Windows zone name)
  }
  formatters.set(tz, made);
  return made;
}

/** How far the zone's wall clock is ahead of UTC at that instant, in ms. */
function offsetAt(tz: string, utcMs: number): number {
  const fmt = formatterFor(tz);
  if (fmt === null) return 0;
  const at = Math.floor(utcMs / 1000) * 1000;
  const f: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(at))) {
    if (part.type !== 'literal') f[part.type] = Number(part.value);
  }
  return Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second) - at;
}

/** A wall-clock reading (packed as if it were UTC) in `tz` → the real instant. */
function wallToUtc(wallMs: number, tz: string): number {
  if (tz === 'UTC') return wallMs;
  // Two passes: the second corrects a guess that landed across a DST change.
  const first = wallMs - offsetAt(tz, wallMs);
  return wallMs - offsetAt(tz, first);
}

function wallOf(t: IcsTime): number {
  return Date.UTC(t.y, t.mo - 1, t.d, t.h, t.mi, t.s);
}

export function systemTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

interface Zones {
  /** The feed's own default zone, when it names a usable one. */
  calendar: string | null;
  /** Where the user is: all-day events start at this zone's midnight. */
  local: string;
}

function zoneOf(t: IcsTime, zones: Zones): string {
  if (t.date) return zones.local;
  if (t.utc) return 'UTC';
  if (t.tzid !== null && formatterFor(t.tzid) !== null) return t.tzid;
  if (zones.calendar !== null && formatterFor(zones.calendar) !== null) return zones.calendar;
  return zones.local;
}

function instantOf(t: IcsTime, zones: Zones): number {
  return wallToUtc(wallOf(t), zoneOf(t, zones));
}

// ------------------------------------------------------- repeating events ---

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number | null;
  /** Last allowed start, as a wall-clock reading in the event's zone. */
  untilWall: number | null;
  byDay: { wd: number; ord: number }[] | null;
  byMonthDay: number[] | null;
  byMonth: number[] | null;
  bySetPos: number[] | null;
  wkst: number;
}

/** Parse an RRULE. Returns null for a rule this expander does not implement. */
function parseRule(rrule: string, tz: string): Rule | null {
  const kv: Record<string, string> = {};
  for (const part of rrule.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) kv[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).toUpperCase();
  }
  const freq = kv.FREQ;
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  for (const unsupported of ['BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE', 'BYSECOND']) {
    if (kv[unsupported] !== undefined) return null;
  }
  const ints = (v: string | undefined): number[] | null => {
    if (v === undefined) return null;
    const list = v.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0);
    return list.length > 0 ? list : null;
  };

  let byDay: Rule['byDay'] = null;
  if (kv.BYDAY !== undefined) {
    byDay = [];
    for (const token of kv.BYDAY.split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token.trim());
      if (m === null) return null;
      byDay.push({ wd: WEEKDAYS.indexOf(m[2]), ord: m[1] ? Number(m[1]) : 0 });
    }
  }

  let untilWall: number | null = null;
  if (kv.UNTIL !== undefined) {
    const until = parseTime(kv.UNTIL, {});
    if (until === null) return null;
    if (until.date) untilWall = Date.UTC(until.y, until.mo - 1, until.d, 23, 59, 59);
    else if (until.utc) {
      const real = wallOf(until);
      untilWall = real + offsetAt(tz, real);
    } else untilWall = wallOf(until);
  }

  const interval = Number(kv.INTERVAL ?? '1');
  const count = kv.COUNT !== undefined ? Number(kv.COUNT) : null;
  if (!Number.isInteger(interval) || interval < 1) return null;
  if (count !== null && (!Number.isInteger(count) || count < 1)) return null;
  const wkst = kv.WKST !== undefined ? WEEKDAYS.indexOf(kv.WKST) : 1;

  return {
    freq,
    interval,
    count,
    untilWall,
    byDay,
    byMonthDay: ints(kv.BYMONTHDAY),
    byMonth: ints(kv.BYMONTH),
    bySetPos: ints(kv.BYSETPOS),
    wkst: wkst < 0 ? 1 : wkst,
  };
}

const dow = (dayMs: number): number => new Date(dayMs).getUTCDay();
const daysIn = (y: number, mo0: number): number => new Date(Date.UTC(y, mo0 + 1, 0)).getUTCDate();

/** Pick by position within one period's set (1 = first, -1 = last). */
function pickPositions(days: number[], positions: number[] | null): number[] {
  if (positions === null) return days;
  const out = new Set<number>();
  for (const pos of positions) {
    const at = pos > 0 ? pos - 1 : days.length + pos;
    if (at >= 0 && at < days.length) out.add(days[at]);
  }
  return [...out].sort((a, b) => a - b);
}

/** The days (as midnight ms) of one month that the rule selects. */
function monthDays(y: number, mo0: number, rule: Rule, startDom: number): number[] {
  const dim = daysIn(y, mo0);
  let set: number[] | null = null;
  if (rule.byMonthDay !== null) {
    set = rule.byMonthDay.map((n) => (n > 0 ? n : dim + 1 + n)).filter((n) => n >= 1 && n <= dim);
  }
  if (rule.byDay !== null) {
    const picked: number[] = [];
    for (const { wd, ord } of rule.byDay) {
      const matches: number[] = [];
      for (let d = 1; d <= dim; d += 1) if (dow(Date.UTC(y, mo0, d)) === wd) matches.push(d);
      if (ord === 0) picked.push(...matches);
      else {
        const at = ord > 0 ? ord - 1 : matches.length + ord;
        if (at >= 0 && at < matches.length) picked.push(matches[at]);
      }
    }
    set = set === null ? picked : set.filter((d) => picked.includes(d));
  }
  if (set === null) set = startDom <= dim ? [startDom] : [];
  const unique = [...new Set(set)].sort((a, b) => a - b);
  return unique.map((d) => Date.UTC(y, mo0, d));
}

/** Upper bound on periods walked, so a rule that never matches cannot spin. */
const MAX_PERIODS = 60_000;

/** Every start the rule produces from `wall0` on, ascending, as wall-clock ms. */
function* ruleStarts(rule: Rule, wall0: number): Generator<number> {
  const tod = ((wall0 % DAY) + DAY) % DAY;
  const day0 = wall0 - tod;
  const start = new Date(day0);
  const y0 = start.getUTCFullYear();
  const mo0 = start.getUTCMonth();
  const dom0 = start.getUTCDate();
  const monthOk = (dayMs: number) => rule.byMonth === null || rule.byMonth.includes(new Date(dayMs).getUTCMonth() + 1);

  // The first occurrence is always the event's own start, whatever the rule says.
  yield wall0;

  for (let k = 0; k < MAX_PERIODS; k += 1) {
    let days: number[] = [];
    if (rule.freq === 'DAILY') {
      const day = day0 + k * rule.interval * DAY;
      const date = new Date(day);
      const dim = daysIn(date.getUTCFullYear(), date.getUTCMonth());
      const byDayOk = rule.byDay === null || rule.byDay.some((b) => b.wd === dow(day));
      const byMonthDayOk =
        rule.byMonthDay === null || rule.byMonthDay.some((n) => (n > 0 ? n : dim + 1 + n) === date.getUTCDate());
      if (byDayOk && byMonthDayOk && monthOk(day)) days = [day];
    } else if (rule.freq === 'WEEKLY') {
      const weekStart = day0 - ((dow(day0) - rule.wkst + 7) % 7) * DAY + k * rule.interval * 7 * DAY;
      const weekdays = rule.byDay === null ? [dow(day0)] : rule.byDay.map((b) => b.wd);
      days = [...new Set(weekdays.map((wd) => weekStart + ((wd - rule.wkst + 7) % 7) * DAY))]
        .sort((a, b) => a - b)
        .filter(monthOk);
      days = pickPositions(days, rule.bySetPos);
    } else if (rule.freq === 'MONTHLY') {
      const index = y0 * 12 + mo0 + k * rule.interval;
      const y = Math.floor(index / 12);
      const mo = index % 12;
      if (rule.byMonth === null || rule.byMonth.includes(mo + 1)) {
        days = pickPositions(monthDays(y, mo, rule, dom0), rule.bySetPos);
      }
    } else {
      const y = y0 + k * rule.interval;
      const months = rule.byMonth === null ? [mo0] : [...rule.byMonth].sort((a, b) => a - b).map((m) => m - 1);
      for (const mo of months) days.push(...monthDays(y, mo, rule, dom0));
      days = pickPositions(days, rule.bySetPos);
    }
    for (const day of days) {
      if (day + tod > wall0) yield day + tod;
    }
  }
}

// ------------------------------------------------------------- call links ---

/** Hosts that mean "this link opens a video call", most specific first. */
const CALL_LINKS: RegExp[] = [
  /https?:\/\/meet\.google\.com\/[a-z0-9][a-z0-9-]*/i,
  /https?:\/\/[\w.-]*zoom\.us\/(?:j|my|w|s)\/[^\s<>"'\\]+/i,
  /https?:\/\/teams\.microsoft\.com\/(?:l\/meetup-join|meet)\/[^\s<>"'\\]+/i,
  /https?:\/\/teams\.live\.com\/meet\/[^\s<>"'\\]+/i,
  /https?:\/\/[\w.-]*webex\.com\/[^\s<>"'\\]+/i,
  /https?:\/\/(?:[\w-]+\.)?whereby\.com\/[^\s<>"'\\]+/i,
  /https?:\/\/meet\.jit\.si\/[^\s<>"'\\]+/i,
];

/** The link that joins the call: Google's own field first, then the event text. */
export function findJoinUrl(ev: Pick<IcsEvent, 'conference' | 'location' | 'description' | 'url'>): string | null {
  const fields = [ev.conference, ev.location, ev.url, ev.description];
  for (const pattern of CALL_LINKS) {
    for (const field of fields) {
      const m = pattern.exec(field);
      if (m !== null) return m[0].replace(/[.,;:)\]]+$/, '');
    }
  }
  return null;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/**
 * The event's page in Google Calendar, rebuilt from its UID — a fallback for an
 * event with no call link. Google's own links carry `eid`, the base64 of
 * "<event id> <calendar email>"; an occurrence of a repeating event appends its
 * original start in UTC to the id.
 */
export function googleEventUrl(uid: string, email: string | null, occurrence: { ms: number; allDay: boolean } | null): string | null {
  if (email === null || !/@google\.com$/i.test(uid)) return null;
  let id = uid.replace(/@google\.com$/i, '').replace(/_R\d{8}(?:T\d{6})?$/, '');
  if (occurrence !== null) {
    const d = new Date(occurrence.ms);
    const day = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
    id += occurrence.allDay ? `_${day}` : `_${day}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  }
  const eid = btoa(`${id} ${email}`).replace(/=+$/, '');
  return `https://www.google.com/calendar/event?eid=${eid}`;
}

// ------------------------------------------------------ Google sign-in ---

/** Read-only, events only — the narrowest permission that lists a calendar's events. */
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';

/** The Google page the browser is sent to for sign-in (installed-app flow with PKCE). */
export function googleAuthUrl(
  authEndpoint: string,
  p: { clientId: string; redirectUri: string; challenge: string; state: string },
): string {
  const q = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPE,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    state: p.state,
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${authEndpoint}?${q.toString()}`;
}

/**
 * Read the "client_secret_….json" file Google offers when a client is created.
 * A Desktop app client is filed under `installed`; a Web one under `web`.
 */
export function parseGoogleClientFile(
  content: string,
): { ok: true; clientId: string; clientSecret: string } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return { ok: false, error: 'that file is not the JSON Google gives for a client' };
  }
  const root = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  if (typeof root.web === 'object' && root.web !== null) {
    return { ok: false, error: 'that file is for a "Web application" client — create one of type "Desktop app" instead' };
  }
  const c = (typeof root.installed === 'object' && root.installed !== null ? root.installed : null) as Record<string, unknown> | null;
  if (c === null || typeof c.client_id !== 'string') return { ok: false, error: 'that file is not the JSON Google gives for a client' };
  if (typeof c.client_secret !== 'string' || c.client_secret === '') {
    return { ok: false, error: 'that file has no client secret in it — add a secret to the client and download the file again' };
  }
  return { ok: true, clientId: c.client_id, clientSecret: c.client_secret };
}

/** When a Google event starts or ends: a `dateTime` instant, or a `date` (all day → local midnight). */
function googleInstant(v: unknown): { ms: number; allDay: boolean } | null {
  if (typeof v !== 'object' || v === null) return null;
  const t = v as Record<string, unknown>;
  if (typeof t.dateTime === 'string') {
    const ms = Date.parse(t.dateTime);
    return Number.isFinite(ms) ? { ms, allDay: false } : null;
  }
  const m = typeof t.date === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.date) : null;
  return m === null ? null : { ms: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(), allDay: true };
}

/**
 * Turn the `items` of a Google Calendar events list (asked with singleEvents,
 * so repeating events are already one item per occurrence) into events.
 */
export function fromGoogleEvents(items: unknown): CalEvent[] {
  const out: CalEvent[] = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (typeof item !== 'object' || item === null) continue;
    const e = item as Record<string, unknown>;
    if (e.status === 'cancelled' || e.eventType === 'workingLocation') continue;
    const start = googleInstant(e.start);
    const end = googleInstant(e.end);
    if (start === null) continue;
    const attendees = Array.isArray(e.attendees) ? (e.attendees as Record<string, unknown>[]) : [];
    if (attendees.some((a) => a !== null && typeof a === 'object' && a.self === true && a.responseStatus === 'declined')) continue;

    const conference = (e.conferenceData ?? {}) as Record<string, unknown>;
    const entries = Array.isArray(conference.entryPoints) ? (conference.entryPoints as Record<string, unknown>[]) : [];
    const video = entries.find((p) => p !== null && typeof p === 'object' && p.entryPointType === 'video' && typeof p.uri === 'string');
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    const joinUrl =
      (str(e.hangoutLink) || str(video?.uri) || null) ??
      findJoinUrl({ conference: '', location: str(e.location), url: '', description: str(e.description) });

    out.push({
      id: `${str(e.id)}|${start.ms}`,
      title: str(e.summary) === '' ? '(no title)' : str(e.summary),
      startMs: start.ms,
      endMs: Math.max(end?.ms ?? start.ms, start.ms),
      allDay: start.allDay,
      joinUrl,
      openUrl: /^https:\/\//.test(str(e.htmlLink)) ? str(e.htmlLink) : null,
      location: str(e.location),
    });
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
}

// ------------------------------------------------------- the Mac's calendar ---

export interface MacAccount {
  title: string;
  /** caldav (Google and most others), exchange, icloud, local, subscribed, other. */
  kind: string;
}

export interface MacCalendarRead {
  /** granted, notDetermined, denied, restricted, writeOnly — or unknown if the output made no sense. */
  access: string;
  accounts: MacAccount[];
  events: CalEvent[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Turn the JSON printed by the Mac calendar reader (native/pulse-calendar.swift)
 * into events. macOS has already expanded repeating events and applied time
 * zones; what is left is finding the call link and dropping what should not ring.
 */
export function fromMacCalendar(raw: unknown): MacCalendarRead {
  if (typeof raw !== 'object' || raw === null) return { access: 'unknown', accounts: [], events: [] };
  const r = raw as Record<string, unknown>;
  const accounts: MacAccount[] = (Array.isArray(r.accounts) ? r.accounts : [])
    .filter((a): a is Record<string, unknown> => typeof a === 'object' && a !== null)
    .map((a) => ({ title: text(a.title), kind: text(a.kind) || 'other' }));

  const byId = new Map<string, CalEvent>();
  for (const item of Array.isArray(r.events) ? r.events : []) {
    if (typeof item !== 'object' || item === null) continue;
    const e = item as Record<string, unknown>;
    const { startMs, endMs } = e;
    if (typeof startMs !== 'number' || typeof endMs !== 'number' || !Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    if (e.cancelled === true || e.declined === true) continue;
    const uid = text(e.uid);
    const allDay = e.allDay === true;
    const id = `${uid}|${startMs}`;
    if (byId.has(id)) continue; // the same event shown through two calendars

    const email = text(e.selfEmail) || (EMAIL.test(text(e.account)) ? text(e.account) : '');
    let occurrence: { ms: number; allDay: boolean } | null = null;
    if (typeof e.occurrenceMs === 'number') {
      // Google names an all-day occurrence by its calendar date, so use the local date as written.
      const d = new Date(e.occurrenceMs);
      occurrence = { ms: allDay ? Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) : e.occurrenceMs, allDay };
    }
    byId.set(id, {
      id,
      title: text(e.title) === '' ? '(no title)' : text(e.title),
      startMs,
      endMs: Math.max(endMs, startMs),
      allDay,
      joinUrl: findJoinUrl({ conference: '', location: text(e.location), url: text(e.url), description: text(e.notes) }),
      openUrl: googleEventUrl(uid, email === '' ? null : email.toLowerCase(), occurrence),
      location: text(e.location),
    });
  }
  return {
    access: text(r.access) || 'unknown',
    accounts,
    events: [...byId.values()].sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title)),
  };
}

// -------------------------------------------------------------- expansion ---

export interface ExpandOptions {
  /** The calendar owner's address: their declined events are left out. */
  selfEmail?: string | null;
  /** Zone for all-day events and zone-less times; defaults to this machine's. */
  localTz?: string;
}

export interface Expanded {
  events: CalEvent[];
  /** Repeating events whose rule this expander cannot follow (shown once, at their first date). */
  unsupportedRules: number;
}

/**
 * Every occurrence that overlaps [fromMs, toMs), soonest first. Cancelled
 * events, and ones the owner declined, are left out.
 */
export function expandCalendar(cal: IcsCalendar, fromMs: number, toMs: number, options: ExpandOptions = {}): Expanded {
  const zones: Zones = { calendar: cal.timezone, local: options.localTz ?? systemTimezone() };
  const self = options.selfEmail ? options.selfEmail.toLowerCase() : null;
  const out: CalEvent[] = [];
  let unsupportedRules = 0;

  // An edited occurrence arrives as its own event; the series must not also
  // produce the original at that slot.
  const replaced = new Map<string, Set<number>>();
  for (const ev of cal.events) {
    if (ev.recurrenceId === null) continue;
    const set = replaced.get(ev.uid) ?? new Set<number>();
    set.add(instantOf(ev.recurrenceId, zones));
    replaced.set(ev.uid, set);
  }

  const declined = (ev: IcsEvent): boolean =>
    self !== null && ev.attendees.some((a) => a.email === self && a.partstat === 'DECLINED');

  for (const ev of cal.events) {
    if (ev.status === 'CANCELLED' || declined(ev)) continue;

    const allDay = ev.start.date;
    const startReal = instantOf(ev.start, zones);
    const durationMs = Math.max(
      0,
      ev.end !== null ? instantOf(ev.end, zones) - startReal : (ev.durationMs ?? (allDay ? DAY : 0)),
    );
    const joinUrl = findJoinUrl(ev);

    const emit = (startMs: number, occurrence: { ms: number; allDay: boolean } | null): void => {
      const endMs = startMs + durationMs;
      // A zero-length event still counts as happening at its start.
      if (startMs >= toMs || Math.max(endMs, startMs + 1) <= fromMs) return;
      out.push({
        id: `${ev.uid}|${startMs}`,
        title: ev.summary === '' ? '(no title)' : ev.summary,
        startMs,
        endMs,
        allDay,
        joinUrl,
        openUrl: googleEventUrl(ev.uid, self, occurrence),
        location: ev.location,
      });
    };

    if (ev.recurrenceId !== null) {
      emit(startReal, { ms: instantOf(ev.recurrenceId, zones), allDay: ev.recurrenceId.date });
      continue;
    }
    if (ev.rrule === null && ev.rdates.length === 0) {
      emit(startReal, null);
      continue;
    }

    const tz = zoneOf(ev.start, zones);
    const wall0 = wallOf(ev.start);
    const skip = new Set<number>(ev.exdates.map((t) => instantOf(t, zones)));
    for (const ms of replaced.get(ev.uid) ?? []) skip.add(ms);
    const starts = new Set<number>();

    const rule = ev.rrule === null ? null : parseRule(ev.rrule, tz);
    if (ev.rrule !== null && rule === null) {
      unsupportedRules += 1;
      starts.add(startReal);
    } else if (rule !== null) {
      // Walk in wall-clock time and convert only what is near the window.
      const nearFrom = fromMs - durationMs - 2 * DAY;
      const nearTo = toMs + 2 * DAY;
      let produced = 0;
      for (const wall of ruleStarts(rule, wall0)) {
        if (rule.untilWall !== null && wall > rule.untilWall && wall !== wall0) break;
        produced += 1;
        if (wall > nearTo) break;
        if (wall >= nearFrom) starts.add(wallToUtc(wall, tz));
        if (rule.count !== null && produced >= rule.count) break;
      }
    } else {
      starts.add(startReal);
    }
    for (const extra of ev.rdates) starts.add(instantOf(extra, zones));

    for (const startMs of starts) {
      if (!skip.has(startMs)) emit(startMs, { ms: startMs, allDay });
    }
  }

  out.sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
  return { events: out, unsupportedRules };
}

// ---------------------------------------------------------- meeting alarm ---

/** Seconds between rings while a meeting alarm is unanswered. */
export const MEET_NAG_GAP_MS = 30_000;
/** From this long after the start, an unanswered alarm rings less often… */
export const MEET_NAG_SLOW_AFTER_MS = 3 * 60_000;
/** …once every this long, so a missed alarm is still caught when you are back. */
export const MEET_NAG_SLOW_GAP_MS = 2 * 60_000;
/** An unanswered meeting stops ringing this long after it started, or when it ends if that is sooner. */
export const MEET_RING_AFTER_MS = 30 * 60_000;
/** Ring state older than this is forgotten. */
const RING_KEEP_MS = DAY;

/** The stretch of time in which a meeting rings: from `leadMs` before its start. */
export function ringWindow(ev: CalEvent, leadMs: number): { from: number; until: number } {
  const lastsUntil = Math.max(ev.endMs, ev.startMs + 60_000);
  return { from: ev.startMs - leadMs, until: Math.min(ev.startMs + MEET_RING_AFTER_MS, lastsUntil) };
}

/** Whether the meeting is ringing right now (in its window and not answered). */
export function isRinging(ev: CalEvent, rings: Record<string, MeetingRing>, now: number, leadMs: number): boolean {
  if (ev.allDay) return false;
  const { from, until } = ringWindow(ev, leadMs);
  return now >= from && now < until && rings[ev.id]?.acked !== true;
}

/**
 * Which meetings should ring now. A meeting rings when its window opens and
 * keeps ringing — every MEET_NAG_GAP_MS at first, then every
 * MEET_NAG_SLOW_GAP_MS — until it is joined or dismissed, or its window closes. All-day events never ring.
 */
export function collectMeetingDue(
  events: CalEvent[],
  rings: Record<string, MeetingRing>,
  now: number,
  leadMs: number,
): { due: CalEvent[]; rings: Record<string, MeetingRing> } {
  const next: Record<string, MeetingRing> = {};
  for (const [id, ring] of Object.entries(rings)) {
    if (now - ring.startMs <= RING_KEEP_MS) next[id] = ring;
  }
  const due: CalEvent[] = [];
  for (const ev of events) {
    if (!isRinging(ev, next, now, leadMs)) continue;
    const ring = next[ev.id];
    const gap = now < ev.startMs + MEET_NAG_SLOW_AFTER_MS ? MEET_NAG_GAP_MS : MEET_NAG_SLOW_GAP_MS;
    if (ring !== undefined && ring.lastAt !== null && now - ring.lastAt < gap) continue;
    next[ev.id] = { startMs: ev.startMs, nudges: (ring?.nudges ?? 0) + 1, lastAt: now, acked: false };
    due.push(ev);
  }
  return { due, rings: next };
}

/**
 * Joined or dismissed: this meeting stops ringing. Only an alarm that has
 * already rung can be answered — whatever was clicked beforehand (opening
 * tomorrow's call the night before), the alarm still rings at its time.
 */
export function ackMeeting(rings: Record<string, MeetingRing>, ev: Pick<CalEvent, 'id' | 'startMs'>): Record<string, MeetingRing> {
  const ring = rings[ev.id];
  if (ring === undefined || ring.nudges === 0) return rings;
  return { ...rings, [ev.id]: { ...ring, startMs: ev.startMs, acked: true } };
}

// ---------------------------------------------------------------- display ---

/** `YYYY-MM-DD` of an instant, in local time. */
export function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The local midnight that starts the day containing `ms`. */
export function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** The address a feed URL belongs to, when the URL names one (Google's does). */
export function emailFromFeedUrl(url: string): string | null {
  try {
    const m = /\/ical\/([^/]+)\//.exec(new URL(url).pathname);
    if (m === null) return null;
    const id = decodeURIComponent(m[1]).toLowerCase();
    return /^[^@\s]+@[^@\s]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Google shows two iCal addresses one above the other. The "public" one
 * (`…/public/basic.ics`) answers only for a calendar shared with the whole
 * world; for a normal private calendar it is a 404. The one Pulse needs is the
 * "secret" one beneath it (`…/private-<key>/basic.ics`).
 */
export function isGooglePublicFeed(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return /(^|\.)google\.com$/i.test(u.hostname) && /\/ical\/[^/]+\/public\//i.test(u.pathname);
  } catch {
    return false;
  }
}

/**
 * Accepts what people paste: https, or the webcal:// form some pages hand out.
 * Plain http is refused — the address is a secret — except for a calendar
 * served from this same machine.
 */
export function normalizeFeedUrl(input: string): string | null {
  const trimmed = input.trim().replace(/^webcals?:\/\//i, 'https://');
  try {
    const url = new URL(trimmed);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url.toString() : null;
  } catch {
    return null;
  }
}
