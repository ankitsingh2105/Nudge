/**
 * Opening a link outside Nudge, never inside an app window.
 *
 * http(s) only — a window.open handler must not be a path to launching
 * arbitrary schemes from untrusted notification text. The one exception is
 * built here, not taken from the text: a claude.ai page opens in the Claude
 * desktop app on that same page (claude://claude.ai/…), not in the browser.
 */
import { execFile } from 'node:child_process';
import { app, shell } from 'electron';
import { claudeAppLink } from '../shared/artifact-core';
import { log } from './log';

/** macOS: every Claude app running right now ("Claude", "Claude 2", …). */
function runningClaudeApps(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-axo', 'comm='], { timeout: 3000 }, (err, stdout) => {
      if (err) return resolve([]);
      const apps = stdout
        .split('\n')
        .map((l) => /^(\/.*?\/Claude[^/]*\.app)\/Contents\/MacOS\/Claude$/.exec(l.trim())?.[1])
        .filter((a): a is string => a !== undefined);
      resolve([...new Set(apps)]);
    });
  });
}

/**
 * The Claude app the link goes to: the system's claude:// app when it is
 * open, else another Claude that is open (more than one copy can be
 * installed, and sending the link to the default would start a second Claude),
 * else the default, which starts it.
 */
async function openInClaude(url: string, deepLink: string): Promise<void> {
  const fallback = (why: string): void => {
    log('external', `Claude app did not take the link (${why}) — opening in the browser`);
    void shell.openExternal(url);
  };
  let target: string | null = null;
  if (process.platform === 'darwin') {
    const running = await runningClaudeApps();
    const def = await app.getApplicationInfoForProtocol('claude://').then((i) => i.path.replace(/\/$/, ''), () => '');
    target = running.find((a) => a === def) ?? running[0] ?? null;
  }
  if (target !== null) {
    execFile('/usr/bin/open', ['-a', target, deepLink], (err) => err && fallback(err.message));
    return;
  }
  if (app.getApplicationNameForProtocol('claude://') !== '') {
    shell.openExternal(deepLink).catch((e: Error) => fallback(e.message));
    return;
  }
  void shell.openExternal(url);
}

export function openExternally(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    const deepLink = claudeAppLink(url);
    if (deepLink !== null) {
      void openInClaude(url, deepLink);
      return;
    }
    void shell.openExternal(url);
  } catch {
    // Not a URL we can open — ignore rather than throw into a click handler.
  }
}
