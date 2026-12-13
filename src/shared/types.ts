/**
 * Contracts shared by the main process, the preload bridge and both renderers.
 *
 * The notification/credential/reply contracts are added by their own tasks
 * (Task 2 and Task 3). This file begins with only the widget-geometry types
 * the two windows need.
 */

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

/** A redacted credential status for the renderer. */
export interface CredsStatus {
  configured: boolean;
  inboxConfigured: boolean;
}
