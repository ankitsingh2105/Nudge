/**
 * Contracts shared by the main process, the preload bridge and both renderers.
 *
 * The notification/credential/reply contracts are added by their own tasks
 * (Task 2 and Task 3). This file begins with only the widget-geometry types
 * the two windows need.
 */

/** Which of the three feeds a notification came from. */
export type NotifSource = 'slack' | 'clickup_mention' | 'clickup_assigned';

export const NOTIF_SOURCES: NotifSource[] = ['slack', 'clickup_mention', 'clickup_assigned'];

/** Where a reply to a notification goes. */
export type ReplyTarget =
  | { kind: 'slack'; channel: string; threadTs: string }
  | { kind: 'clickup'; taskId: string };

/** A single item in the feed, normalized across Slack and ClickUp. */
export interface Notification {
  id: string;
  source: NotifSource;
  title: string;
  preview: string;
  author: string;
  /** When it happened, Unix milliseconds. Drives ordering and the high-water mark. */
  tsMs: number;
  /** Where "Open in Slack/ClickUp" goes. */
  openUrl: string;
  reply: ReplyTarget;
}

/** Per-source high-water marks: the newest tsMs already announced, or null. */
export type HighWaterMarks = Record<NotifSource, number | null>;

/** A personal task with time-based reminders. */
export type TaskStatus = 'scheduled' | 'active' | 'done';

export interface Task {
  id: string;
  title: string;
  /** Clock time (Unix ms) at which it auto-starts and nags you, or null for a plain to-do. */
  startAt: number | null;
  /** The work-session length, chosen when the task is added. */
  durationMs: number;
  status: TaskStatus;
  /** When active, the end of the current work window (Unix ms). */
  endAt: number | null;
  /** How many "time to start 👋" nags have fired (capped at MAX_NUDGES). */
  startNudges: number;
  /** Whether you acknowledged the start nag. */
  startAcked: boolean;
  /** How many "still on it?" nags have fired for the current window. */
  endNudges: number;
  /** Whether you acknowledged the end nag. */
  endAcked: boolean;
  /** When the last nag fired, to enforce the 1-minute gap. */
  lastNudgeAt: number | null;
  createdAt: number;
  completedAt: number | null;
}

/** What the edit form can change; a key left out means "leave as it is". */
export interface TaskEdit {
  title?: string;
  /** A new alarm time, or null to remove the alarm. */
  startAt?: number | null;
  durationMs?: number;
}

/** A reminder the task loop should surface right now. */
export interface TaskDue {
  type: 'start' | 'end';
  task: Task;
}

/** Which screen edge the widget is parked against. */
export type WidgetEdge = 'left' | 'right' | 'top' | 'bottom';

/** The corners a user can pick from — a named (edge, ratio) pair. */
export type WidgetCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export const CORNER_DOCK: Record<WidgetCorner, { edge: WidgetEdge; offsetRatio: number }> = {
  'bottom-right': { edge: 'bottom', offsetRatio: 1 },
  'bottom-left': { edge: 'bottom', offsetRatio: 0 },
  'top-right': { edge: 'top', offsetRatio: 1 },
  'top-left': { edge: 'top', offsetRatio: 0 },
};

export const CORNER_LABEL: Record<WidgetCorner, string> = {
  'bottom-right': 'Bottom right',
  'bottom-left': 'Bottom left',
  'top-right': 'Top right',
  'top-left': 'Top left',
};

/** The corner an (edge, ratio) pair is nearest, for showing the current choice. */
export function cornerFor(edge: WidgetEdge, offsetRatio: number): WidgetCorner {
  const far = offsetRatio >= 0.5;
  if (edge === 'top') return far ? 'top-right' : 'top-left';
  if (edge === 'bottom') return far ? 'bottom-right' : 'bottom-left';
  const side = edge === 'right' ? 'right' : 'left';
  return (far ? `bottom-${side}` : `top-${side}`) as WidgetCorner;
}

/** How large the badge is drawn; the window grows with it (see config.ts). */
export type BadgeSize = 'small' | 'medium' | 'large';

/**
 * The private-inbox session credentials ClickUp's web app uses. Unlike the
 * long-lived `pk_` token, these expire and have to be re-grabbed from a logged
 * -in browser — the reference CLI uses exactly this shape.
 */
export interface ClickupInboxCreds {
  /** Regional frontdoor host, e.g. `frontdoor-prod-ap-southeast-2-2.clickup.com`. */
  host: string;
  workspaceId: string;
  authorization: string;
  csrf: string;
  sessionId: string;
}

/**
 * Everything Pulse needs to read and reply. `clickupInbox` is optional: without
 * it, ClickUp mentions are disabled but assigned tasks and all replies still
 * work (they use the stable `pk_` token).
 */
export interface Credentials {
  slackToken: string;
  clickupToken: string;
  clickupInbox: ClickupInboxCreds | null;
}

/** The loose shape the setup form collects, before validation. */
export interface CredentialsInput {
  slackToken?: string;
  clickupToken?: string;
  clickupInbox?: Partial<ClickupInboxCreds> | null;
}

/** Result of a save attempt, as returned to the renderer (never the tokens). */
export type CredsSaveResult = { ok: true } | { ok: false; missing: string[] };

/** Result of posting a reply. */
export type ReplyResult = { ok: true } | { ok: false; error: string };

/** Which sources need their credentials refreshed. */
export interface ReauthState {
  inbox: boolean;
  slack: boolean;
}

/** One occurrence of a calendar event (a repeating event yields one per occurrence). */
export interface CalEvent {
  /** Unique per occurrence: the event's UID plus this occurrence's start. */
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** The link that joins the video call, or null if the event has none. */
  joinUrl: string | null;
  /** The event's page in Google Calendar, when it can be worked out. */
  openUrl: string | null;
  location: string;
}

/** How far a meeting's alarm has got. */
export interface MeetingRing {
  /** The meeting's start, kept so stale entries can be dropped. */
  startMs: number;
  nudges: number;
  lastAt: number | null;
  /** Joined or dismissed — it rings no more. */
  acked: boolean;
}

/** What the calendar tab shows. Never carries the feed address. */
export interface CalendarState {
  /** Whether a calendar is connected, by either route. */
  connected: boolean;
  /** Where the events come from: Google sign-in, this Mac's own calendar accounts, or a pasted iCal address. */
  source: 'google' | 'address' | 'mac' | null;
  /** The calendar's name as the feed gives it (or the Mac's account names). */
  name: string;
  /** Today onwards, soonest first. */
  events: CalEvent[];
  /** Ids of the meetings ringing right now. */
  ringing: string[];
  /** Why the last fetch failed, or null if it worked (or none has run). */
  error: string | null;
  /** When the events were last fetched successfully (Unix ms), or null. */
  fetchedAt: number | null;
}

/** Result of saving a calendar address. */
export type CalendarSaveResult = { ok: true; state: CalendarState } | { ok: false; error: string };

/** Per-machine app settings. */
export interface AppSettings {
  pollSeconds: number;
  sound: boolean;
  ringOnAlert: boolean;
  osNotification: boolean;
  theme: 'dark' | 'light';
  /** Start Pulse when you log in to the Mac (packaged app only). */
  launchAtLogin: boolean;
  /** Ring and open the panel when a calendar meeting is about to start. */
  meetingAlarm: boolean;
  /** How many minutes before a meeting's start the alarm first rings. */
  meetingLeadMin: number;
  /** Ring at 10:00 and 11:00 every day as a reminder to look at the trending lists. */
  trendingReminder: boolean;
  /** The panel's accent colour. */
  themeColor: import('./colors').ColorName;
  /** The colour of the bot on the widget. */
  botColor: import('./colors').ColorName;
  /** Slack channels you turned off: nothing from them is shown or rings. */
  mutedSlackChannels: { id: string; name: string }[];
  /** Ring when the scheduled AI-news briefing is ready. */
  newsAlarm: boolean;
  /** When the AI-news briefing is built each day, as local `HH:MM` (at most six). */
  newsTimes: string[];
  /** Which sources the briefing reads; a source turned off is never contacted. */
  newsSources: Record<NewsSource, boolean>;
}

/** A redacted credential status for the renderer. */
export interface CredsStatus {
  configured: boolean;
  inboxConfigured: boolean;
}

/**
 * What a source is actually doing, so an empty list is never ambiguous:
 * `off` = no credential saved, `pending` = not checked yet, `ok` = last check
 * worked, `error` = last check failed (detail says why), `reauth` = the
 * credential was rejected.
 */
export type SourceState = 'off' | 'pending' | 'ok' | 'error' | 'reauth';

export interface SourceStatus {
  state: SourceState;
  /** One human-readable line: who we are connected as, or what went wrong. */
  detail: string;
  /** Items this source contributed on its last successful check. */
  count: number;
  /** When it was last checked (Unix ms), or null if never. */
  checkedAt: number | null;
}

export interface AppStatus {
  slack: SourceStatus;
  clickupAssigned: SourceStatus;
  clickupMentions: SourceStatus;
}

/** Where a trending list comes from. */
export type TrendingSource = 'github' | 'huggingface';

export const TRENDING_SOURCES: TrendingSource[] = ['github', 'huggingface'];

/** A link the user saved by hand: something they made and want one click away. */
export interface Artifact {
  id: string;
  title: string;
  url: string;
  createdAt: number;
}

/** One repository on a trending list (GitHub's daily page, or Hugging Face's trending models). */
export interface TrendingRepo {
  /** 1-based position on the page. */
  rank: number;
  /** `owner/name`. */
  fullName: string;
  description: string;
  language: string | null;
  /** Total stars at the time of the snapshot. */
  stars: number;
  /** Stars gained in the last 24 hours, as GitHub reports it. */
  starsToday: number;
  url: string;
  /** Hugging Face only: downloads in the last month. */
  downloads?: number;
}

/** The top repos as they stood on one calendar day (local time). */
export interface TrendingDay {
  /** `YYYY-MM-DD`, local. */
  day: string;
  /** When this day's list was last refreshed (Unix ms). */
  fetchedAt: number;
  repos: TrendingRepo[];
}

/** What the trending tab shows: the stored days, newest first, plus the last fetch outcome. */
export interface TrendingState {
  days: TrendingDay[];
  /** Why the last fetch failed, or null if it worked (or none has run). */
  error: string | null;
  /** When a fetch was last attempted (Unix ms), or null if never. */
  checkedAt: number | null;
}

/** The free, keyless places the AI-news briefing is collected from. */
export type NewsSource = 'hackernews' | 'reddit' | 'github' | 'googlenews' | 'rss';

export const NEWS_SOURCES: NewsSource[] = ['hackernews', 'reddit', 'github', 'googlenews', 'rss'];

/** One place a story was seen: which source, the chip text, and how much attention it got there. */
export interface NewsMention {
  source: NewsSource;
  /** The chip's name: `hn`, `r/LocalLLaMA`, `github`, `google news`, or the feed's name. */
  label: string;
  /** Points, upvotes or stars; null where the source has no such number (feeds, Reddit's RSS). */
  engagement: number | null;
  comments: number | null;
  /** The comment thread (HN item, Reddit thread), when it is not the story's own link. */
  discussionUrl: string | null;
}

/** One story in a briefing, after duplicates from different sources were merged. */
export interface NewsItem {
  /** Stable for the same link, so the AI's picks can be matched back. */
  id: string;
  title: string;
  /** The best link: the original article in preference to an aggregator's page. */
  url: string;
  /** Plain text only — feed HTML is never rendered. */
  snippet: string;
  publishedAt: number | null;
  mentions: NewsMention[];
  /** Popularity score, or the AI's 0–10 when it ranked the briefing. */
  score: number;
  /** The AI's one-line "why it matters", or null. */
  summary: string | null;
}

/** One day's AI-news briefing. A later build of the same day replaces it. */
export interface NewsBriefing {
  /** `YYYY-MM-DD`, local. */
  day: string;
  builtAt: number;
  items: NewsItem[];
  ranking: 'ai' | 'popularity';
  /** Who ranked it when `ranking` is `ai` (e.g. `Gemini`), else null. */
  rankedBy: string | null;
  /** Why the AI did not rank it (shown as a status line), or null. */
  aiNote: string | null;
  sourceErrors: { source: NewsSource; error: string }[];
}

/** What the news tab shows: saved briefings, newest first, plus the state of the current build. */
export interface NewsState {
  briefings: NewsBriefing[];
  building: boolean;
  /** Why the last build produced nothing, or null. */
  error: string | null;
  /** When a build was last attempted (Unix ms), or null. */
  checkedAt: number | null;
}
