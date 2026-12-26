/** Build-time / app-wide constants. No backend — Pulse is local-only. */
import type { BadgeSize } from './types';

/** Default poll cadence, in seconds, and the floor a user may set it to. */
export const POLL_SECONDS_DEFAULT = 20;
export const POLL_SECONDS_FLOOR = 10;

/**
 * How far back a notification may be and still show. Nothing older than two weeks
 * surfaces (it was one; ClickUp tags from 8-12 days back went missing) — for Slack mentions/DMs and both ClickUp sources alike. Enforced
 * centrally in the poller (see poller-core) so every source is clamped the same
 * way; ClickUp's assigned fetch also passes it as an API-side date filter.
 */
export const RECENT_WINDOW_DAYS = 14;
export const RECENT_WINDOW_MS = RECENT_WINDOW_DAYS * 86_400_000;

/** API hosts. The ClickUp inbox host is private and resolved at runtime. */
export const SLACK_API_BASE = 'https://slack.com/api';
export const CLICKUP_API_BASE = 'https://api.clickup.com/api/v2';

/** How wide the badge artwork is drawn, per the size the user picked. */
export const BADGE_PX: Record<BadgeSize, number> = {
  small: 60,
  medium: 78,
  large: 96,
};

/**
 * The window is larger than the badge so an animation can overflow the badge
 * without being clipped by the OS. 2.6x mirrors digistay-desktop, which sized
 * it for a flight animation; Pulse's wave + mail pop fits the same envelope.
 */
const WINDOW_TO_BADGE = 2.6;

/** Where the badge sits inside that window, as a fraction of its width. */
export const BADGE_LAP = { left: 0.57, right: 0.52, top: 0.61, bottom: 0.16 };

/** Visible gap between the badge and the screen edge it is docked to. */
export const BADGE_EDGE_GAP = 6;

/** The widget window's on-screen footprint, in logical pixels. */
export function widgetSizeFor(size: BadgeSize): number {
  return Math.round(BADGE_PX[size] * WINDOW_TO_BADGE);
}

/**
 * Gap between the widget WINDOW and the screen edge. Zero on purpose: the
 * window is a transparent canvas larger than the badge, so the visible gap is
 * set in the renderer against the badge, not here against the canvas.
 */
export const WIDGET_EDGE_GAP = 0;
