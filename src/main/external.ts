/**
 * Opening a link in the user's real browser, never inside an app window.
 *
 * digistay-desktop routed this through a PMS-aware helper; Pulse only ever
 * opens Slack/ClickUp deep links, so a thin wrapper over shell.openExternal is
 * all it needs. http(s) only — a window.open handler must not be a path to
 * launching arbitrary schemes from untrusted notification text.
 */
import { shell } from 'electron';

export function openExternally(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      void shell.openExternal(url);
    }
  } catch {
    // Not a URL we can open — ignore rather than throw into a click handler.
  }
}
