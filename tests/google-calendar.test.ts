/**
 * The whole Google sign-in, end to end, against a stand-in Google: the browser
 * step is played by a fetch that follows the redirect back to Pulse's one-time
 * local port, and the stand-in checks PKCE and the client secret like Google does.
 */
import http from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readGoogleCalendar, signInGoogle, type GoogleEndpoints } from '../src/main/google-calendar';

const CLIENT = '123-abc.apps.googleusercontent.com';
const SECRET = 'test-secret';

let server: http.Server;
let endpoints: GoogleEndpoints;
/** What the stand-in does at the consent screen. */
let consent: 'allow' | 'deny' = 'allow';
let challenge = '';
let redirect = '';
const seen = { tokenCalls: 0, apiCalls: 0, apiDisabled: false };

function form(req: http.IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => resolve(new URLSearchParams(raw)));
  });
}

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/auth') {
      challenge = url.searchParams.get('code_challenge') ?? '';
      redirect = url.searchParams.get('redirect_uri') ?? '';
      const back = new URL(redirect);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      if (consent === 'allow') back.searchParams.set('code', 'CODE-1');
      else back.searchParams.set('error', 'access_denied');
      res.writeHead(302, { Location: back.toString() });
      res.end();
      return;
    }
    if (url.pathname === '/token') {
      seen.tokenCalls++;
      const f = await form(req);
      if (f.get('client_id') !== CLIENT || f.get('client_secret') !== SECRET) return json(401, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        const ok =
          f.get('code') === 'CODE-1' &&
          f.get('redirect_uri') === redirect &&
          createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') === challenge;
        return ok ? json(200, { access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 3600 }) : json(400, { error: 'invalid_grant' });
      }
      if (f.get('grant_type') === 'refresh_token') {
        return f.get('refresh_token') === 'RT-1' ? json(200, { access_token: 'AT-2', expires_in: 3600 }) : json(400, { error: 'invalid_grant' });
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/api/calendars/primary/events') {
      seen.apiCalls++;
      if (!/^Bearer AT-/.test(req.headers.authorization ?? '')) return json(401, { error: { message: 'Invalid Credentials' } });
      if (seen.apiDisabled) return json(403, { error: { message: 'Google Calendar API has not been used in project 1 before or it is disabled.' } });
      if (url.searchParams.get('pageToken') === null) {
        return json(200, {
          summary: 'me@example.com',
          nextPageToken: 'P2',
          items: [{ id: 'a', summary: 'Stand up', hangoutLink: 'https://meet.google.com/abc-defg-hij', htmlLink: 'https://www.google.com/calendar/event?eid=a', start: { dateTime: '2026-12-24T11:30:00+05:30' }, end: { dateTime: '2026-12-24T12:00:00+05:30' } }],
        });
      }
      return json(200, { summary: 'me@example.com', items: [{ id: 'b', summary: 'Review', start: { dateTime: '2026-12-24T15:00:00+05:30' }, end: { dateTime: '2026-12-24T15:30:00+05:30' } }] });
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  endpoints = { auth: `${base}/auth`, token: `${base}/token`, api: `${base}/api` };
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Plays the browser: load the sign-in page and follow Google's redirect back to Pulse. */
const browser = (url: string): void => void fetch(url).then((r) => r.text());

describe('Google sign-in', () => {
  test('signs in, then reads every page of the calendar', async () => {
    consent = 'allow';
    const creds = await signInGoogle(CLIENT, SECRET, browser, endpoints, 5000);
    expect(creds).toEqual({ clientId: CLIENT, clientSecret: SECRET, refreshToken: 'RT-1' });

    const read = await readGoogleCalendar(creds, Date.parse('2026-12-24T00:00:00Z'), Date.parse('2026-12-31T00:00:00Z'), endpoints);
    expect(read.name).toBe('me@example.com');
    expect(read.events.map((e) => [e.title, e.joinUrl])).toEqual([
      ['Stand up', 'https://meet.google.com/abc-defg-hij'],
      ['Review', null],
    ]);
  });

  test('reuses the access token instead of asking Google again', async () => {
    const before = seen.tokenCalls;
    await readGoogleCalendar({ clientId: CLIENT, clientSecret: SECRET, refreshToken: 'RT-1' }, 0, 1, endpoints);
    expect(seen.tokenCalls).toBe(before);
  });

  test('says so when the user refuses', async () => {
    consent = 'deny';
    await expect(signInGoogle(CLIENT, SECRET, browser, endpoints, 5000)).rejects.toThrow(/cancelled, or access was not allowed/);
  });

  test('says so when the client ID or secret is wrong', async () => {
    consent = 'allow';
    await expect(signInGoogle(CLIENT, 'wrong', browser, endpoints, 5000)).rejects.toThrow(/did not accept the client ID and secret/);
  });

  test('gives up when the browser never comes back', async () => {
    await expect(signInGoogle(CLIENT, SECRET, () => undefined, endpoints, 150)).rejects.toThrow(/was not finished/);
  });

  test('ignores a request that does not carry this sign-in’s state', async () => {
    consent = 'allow';
    let port = '';
    const p = signInGoogle(
      CLIENT,
      SECRET,
      (url) => {
        port = new URL(new URL(url).searchParams.get('redirect_uri') ?? '').port;
        void fetch(`http://127.0.0.1:${port}/?code=STOLEN&state=guess`).then((r) => {
          expect(r.status).toBe(404);
          browser(url);
        });
      },
      endpoints,
      5000,
    );
    await expect(p).resolves.toMatchObject({ refreshToken: 'RT-1' });
  });

  test('a revoked sign-in and a switched-off API are each named', async () => {
    await expect(readGoogleCalendar({ clientId: CLIENT, clientSecret: SECRET, refreshToken: 'REVOKED' }, 0, 1, endpoints)).rejects.toThrow(/no longer valid/);
    seen.apiDisabled = true;
    await expect(readGoogleCalendar({ clientId: CLIENT, clientSecret: SECRET, refreshToken: 'RT-1' }, 0, 1, endpoints)).rejects.toThrow(/not switched on/);
    seen.apiDisabled = false;
  });
});
