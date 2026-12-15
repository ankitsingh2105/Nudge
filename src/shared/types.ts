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

/** Per-machine app settings. */
export interface AppSettings {
  pollSeconds: number;
  sound: boolean;
  ringOnAlert: boolean;
  osNotification: boolean;
  theme: 'dark' | 'light';
}

/** A redacted credential status for the renderer. */
export interface CredsStatus {
  configured: boolean;
  inboxConfigured: boolean;
}
