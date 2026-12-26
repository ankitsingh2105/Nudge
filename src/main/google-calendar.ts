/**
 * Google sign-in for the calendar — the installed-app OAuth flow.
 *
 * Pulse opens Google's own sign-in page in the user's browser (so passkeys,
 * security keys and company sign-in rules all work as usual) and listens on a
 * one-time 127.0.0.1 port for Google to hand back a code. The code is swapped
 * for a refresh token (with PKCE, so an intercepted code is useless), and from
 * then on the calendar is read through the Calendar API — read-only, events
 * only. Pulse never sees the Google password.
 *
 * Google gives no shared client for this: the user creates a "Desktop app"
 * OAuth client in their own Google Cloud project and pastes its ID and secret.
 *
 * No Electron imports — the browser opener is passed in — so the whole flow is
 * exercised in tests against a stand-in server.
 */
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fromGoogleEvents, googleAuthUrl } from '../shared/calendar-core';
import type { CalEvent } from '../shared/types';

export interface GoogleEndpoints {
  auth: string;
  token: string;
  api: string;
}
export const GOOGLE: GoogleEndpoints = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://www.googleapis.com/calendar/v3',
};

export interface GoogleCreds {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

const SIGN_IN_WAIT_MS = 5 * 60_000;
const TIMEOUT_MS = 30_000;

const PAGE = (title: string, line: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Nudge</title><body style="font:16px -apple-system,sans-serif;background:#0b0b0d;color:#e8e8ea;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="font-weight:600">${title}</h2><p style="color:#9a9aa2">${line}</p></div>`;

/** Words for the `error` Google puts on the redirect, or in a token answer. */
function explain(code: string, detail = ''): string {
  if (code === 'access_denied') return 'Google sign-in was cancelled, or access was not allowed';
  if (code === 'invalid_client' || code === 'unauthorized_client')
    return 'Google did not accept the client ID and secret — copy both again from a client of type "Desktop app"';
  if (code === 'invalid_grant') return 'the Google sign-in is no longer valid — sign in again';
  if (code === 'redirect_uri_mismatch') return 'this client is not a "Desktop app" client — create one of that type';
  return `Google refused: ${detail || code}`;
}

async function tokenCall(endpoints: GoogleEndpoints, form: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(endpoints.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(explain(String(body.error ?? res.status), String(body.error_description ?? '')));
  return body;
}

/** Only one sign-in at a time: starting another abandons the one before. */
let abandon: (() => void) | null = null;

/**
 * Run the browser sign-in. Resolves with the credentials to keep, or rejects
 * with a user-readable reason (cancelled, refused, never finished).
 */
export function signInGoogle(
  clientId: string,
  clientSecret: string,
  open: (url: string) => void,
  endpoints: GoogleEndpoints = GOOGLE,
  waitMs = SIGN_IN_WAIT_MS,
): Promise<GoogleCreds> {
  abandon?.();
  return new Promise((resolve, reject) => {
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(24).toString('base64url');
    let redirectUri = '';
    let settled = false;

    const finish = (err: Error | null, creds?: GoogleCreds): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      abandon = null;
      server.close();
      server.closeAllConnections?.();
      if (err !== null || creds === undefined) reject(err ?? new Error('Google sign-in failed'));
      else resolve(creds);
    };

    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const html = (title: string, line: string): void => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(PAGE(title, line));
      };
      // Anything that is not Google's answer to THIS sign-in (a favicon, a stray probe) is ignored.
      if (url.pathname !== '/' || url.searchParams.get('state') !== state) {
        res.writeHead(404, { Connection: 'close' });
        res.end();
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      if (error !== null || code === null) {
        html('Nudge was not connected', 'You can close this tab and try again from Nudge.');
        finish(new Error(explain(error ?? 'no code returned')));
        return;
      }
      tokenCall(endpoints, {
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      }).then(
        (body) => {
          if (typeof body.refresh_token !== 'string' || body.refresh_token === '') {
            html('Nudge was not connected', 'Google did not give a lasting sign-in. Try again from Nudge.');
            finish(new Error('Google did not give a lasting sign-in — try again'));
            return;
          }
          if (typeof body.access_token === 'string') {
            access = { for: body.refresh_token, token: body.access_token, expMs: Date.now() + (Number(body.expires_in) || 3000) * 1000 };
          }
          html('Nudge is connected to your calendar', 'You can close this tab.');
          finish(null, { clientId, clientSecret, refreshToken: body.refresh_token });
        },
        (err: unknown) => {
          html('Nudge was not connected', 'You can close this tab and try again from Nudge.');
          finish(err instanceof Error ? err : new Error(String(err)));
        },
      );
    });

    const timer = setTimeout(
      () => finish(new Error('the Google sign-in was not finished — if Google showed an error page, read it: an "admin policy" message means your company blocks this')),
      waitMs,
    );
    abandon = () => finish(new Error('a newer sign-in was started'));
    server.on('error', () => finish(new Error(`could not start the sign-in on this ${process.platform === 'darwin' ? 'Mac' : 'computer'}`)));
    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      open(googleAuthUrl(endpoints.auth, { clientId, redirectUri, challenge, state }));
    });
  });
}

/** The short-lived access token, kept in memory only. */
let access: { for: string; token: string; expMs: number } | null = null;

async function accessToken(creds: GoogleCreds, endpoints: GoogleEndpoints): Promise<string> {
  if (access !== null && access.for === creds.refreshToken && access.expMs - Date.now() > 60_000) return access.token;
  const body = await tokenCall(endpoints, {
    grant_type: 'refresh_token',
    refresh_token: creds.refreshToken,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  });
  if (typeof body.access_token !== 'string') throw new Error('Google gave no access — sign in again');
  access = { for: creds.refreshToken, token: body.access_token, expMs: Date.now() + (Number(body.expires_in) || 3000) * 1000 };
  return access.token;
}

const FIELDS =
  'summary,nextPageToken,items(id,status,summary,location,description,htmlLink,hangoutLink,eventType,start,end,attendees(self,responseStatus),conferenceData/entryPoints)';

/** Read the signed-in user's own calendar between two instants. Throws with a user-readable message. */
export async function readGoogleCalendar(
  creds: GoogleCreds,
  fromMs: number,
  toMs: number,
  endpoints: GoogleEndpoints = GOOGLE,
): Promise<{ name: string; events: CalEvent[] }> {
  const token = await accessToken(creds, endpoints);
  const items: unknown[] = [];
  let name = '';
  let pageToken: string | null = null;
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: new Date(fromMs).toISOString(),
      timeMax: new Date(toMs).toISOString(),
      maxResults: '250',
      fields: FIELDS,
    });
    if (pageToken !== null) q.set('pageToken', pageToken);
    const res = await fetch(`${endpoints.api}/calendars/primary/events?${q.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = (body.error ?? {}) as Record<string, unknown>;
      const message = String(err.message ?? '');
      if (res.status === 401) {
        access = null;
        throw new Error('the Google sign-in is no longer valid — sign in again');
      }
      if (/has not been used|is disabled|accessNotConfigured/i.test(message + JSON.stringify(err.errors ?? '')))
        throw new Error('the Google Calendar API is not switched on in your Cloud project — do step 2, wait a minute, then retry');
      throw new Error(`Google Calendar answered ${res.status}${message !== '' ? ` — ${message}` : ''}`);
    }
    if (typeof body.summary === 'string') name = body.summary;
    if (Array.isArray(body.items)) items.push(...body.items);
    pageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : null;
    if (pageToken === null) break;
  }
  return { name, events: fromGoogleEvents(items) };
}
