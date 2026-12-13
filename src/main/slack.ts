/**
 * Slack client. Reads the user's @-mentions (search.messages) and DMs
 * (conversations.history on IMs) with a user token, and posts replies as the
 * user. Only the pure pieces — the mappers and the error classifier — are unit
 * tested; the live fetch is verified by a smoke run with a real token, because
 * search indexing and the exact query are things only a real workspace proves.
 */
import { SLACK_API_BASE } from '../shared/config';
import type { Notification, ReplyTarget } from '../shared/types';

export type SlackErrorKind = 'ok' | 'auth' | 'rate_limit' | 'other';

export interface SlackSelf {
  id: string;
  handle: string;
}

interface SlackEnvelope {
  ok: boolean;
  error?: string;
}

/** A match from search.messages. */
export interface SlackMatch {
  type?: string;
  user?: string;
  username?: string;
  bot_id?: string;
  subtype?: string;
  ts: string;
  thread_ts?: string;
  text: string;
  channel: { id: string; name?: string; is_im?: boolean; is_mpim?: boolean };
  permalink?: string;
}

/** A message from conversations.history on an IM. */
export interface SlackDmMessage {
  user?: string;
  bot_id?: string;
  subtype?: string;
  ts: string;
  thread_ts?: string;
  text: string;
}

const AUTH_ERRORS = new Set([
  'invalid_auth',
  'not_authed',
  'account_inactive',
  'token_revoked',
  'token_expired',
  'no_permission',
]);

export function classifySlackError(resp: SlackEnvelope): SlackErrorKind {
  if (resp.ok) return 'ok';
  if (resp.error === 'ratelimited') return 'rate_limit';
  if (resp.error && AUTH_ERRORS.has(resp.error)) return 'auth';
  return 'other';
}

function tsToMs(ts: string): number {
  return Math.round(parseFloat(ts) * 1000);
}

function isBroadcastOnly(text: string, selfId: string): boolean {
  const personal = text.includes(`<@${selfId}>`);
  const broadcast = /<!(channel|here|everyone)>/.test(text);
  return broadcast && !personal;
}

/** A search match → Notification, or null if it is not a personal mention. */
export function mapMatchToNotification(match: SlackMatch, selfId: string): Notification | null {
  if (match.user === selfId) return null; // self-authored
  if (match.bot_id || match.subtype === 'bot_message') return null;
  if (!match.text.includes(`<@${selfId}>`)) return null; // require a real @-mention
  if (isBroadcastOnly(match.text, selfId)) return null;

  const reply: ReplyTarget = {
    kind: 'slack',
    channel: match.channel.id,
    threadTs: match.thread_ts ?? match.ts,
  };
  const title = match.channel.is_im ? 'Direct message' : `#${match.channel.name ?? match.channel.id}`;
  return {
    id: `slack:${match.channel.id}:${match.ts}`,
    source: 'slack',
    title,
    preview: match.text,
    author: match.username ?? match.user ?? 'Someone',
    tsMs: tsToMs(match.ts),
    openUrl: match.permalink ?? '',
    reply,
  };
}

/** A DM message → Notification, or null if it is the user's own or a system message. */
export function mapDmToNotification(
  message: SlackDmMessage,
  channelId: string,
  selfId: string,
  authorName?: string,
): Notification | null {
  if (message.user === selfId) return null;
  if (message.bot_id || message.subtype) return null; // bots and join/leave/system

  const reply: ReplyTarget = { kind: 'slack', channel: channelId, threadTs: message.thread_ts ?? message.ts };
  return {
    id: `slack:${channelId}:${message.ts}`,
    source: 'slack',
    title: 'Direct message',
    preview: message.text,
    author: authorName ?? message.user ?? 'Direct message',
    tsMs: tsToMs(message.ts),
    openUrl: `https://slack.com/app_redirect?channel=${channelId}`,
    reply,
  };
}

async function slackGet<T extends SlackEnvelope>(token: string, method: string, params: Record<string, string>): Promise<T> {
  const url = `${SLACK_API_BASE}/${method}?${new URLSearchParams(params).toString()}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  return (await res.json()) as T;
}

/** auth.test → the token owner's id and handle, resolved once by the poller. */
export async function resolveSlackSelf(token: string): Promise<SlackSelf> {
  const data = await slackGet<SlackEnvelope & { user_id?: string; user?: string }>(token, 'auth.test', {});
  if (!data.ok || !data.user_id) throw new Error(`slack auth.test failed: ${data.error ?? 'unknown'}`);
  return { id: data.user_id, handle: data.user ?? '' };
}

/**
 * Mentions + DMs for this user, newest-first-ish (the poller re-sorts). On a
 * rate-limit it backs off and returns an empty list for the cycle rather than
 * throwing — one quiet poll beats a crash.
 */
export async function fetchSlackNotifications(
  token: string,
  self: SlackSelf,
): Promise<Notification[] | { reauth: true }> {
  const out: Notification[] = [];

  // --- Mentions via search.messages (query by handle; mapper keeps only real @-mentions) ---
  if (self.handle) {
    const search = await slackGet<
      SlackEnvelope & { messages?: { matches?: SlackMatch[] } }
    >(token, 'search.messages', { query: `@${self.handle}`, sort: 'timestamp', count: '30' });
    const kind = classifySlackError(search);
    if (kind === 'auth') return { reauth: true };
    if (kind === 'rate_limit') return out;
    for (const match of search.messages?.matches ?? []) {
      const n = mapMatchToNotification(match, self.id);
      if (n) out.push(n);
    }
  }

  // --- DMs via conversations.list(im) + conversations.history ---
  const ims = await slackGet<SlackEnvelope & { channels?: { id: string; user?: string }[] }>(
    token,
    'conversations.list',
    { types: 'im', limit: '50', exclude_archived: 'true' },
  );
  const imsKind = classifySlackError(ims);
  if (imsKind === 'auth') return { reauth: true };
  if (imsKind === 'rate_limit') return out;
  for (const im of (ims.channels ?? []).slice(0, 30)) {
    const history = await slackGet<SlackEnvelope & { messages?: SlackDmMessage[] }>(token, 'conversations.history', {
      channel: im.id,
      limit: '5',
    });
    if (classifySlackError(history) === 'rate_limit') break;
    for (const message of history.messages ?? []) {
      const n = mapDmToNotification(message, im.id, self.id);
      if (n) out.push(n);
    }
  }

  return out;
}

/** Posts a reply as the user, threaded under the original message. */
export async function postSlackReply(
  token: string,
  target: Extract<ReplyTarget, { kind: 'slack' }>,
  text: string,
): Promise<void> {
  const res = await fetch(`${SLACK_API_BASE}/chat.postMessage`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ channel: target.channel, thread_ts: target.threadTs, text }),
  });
  const data = (await res.json()) as SlackEnvelope;
  if (!data.ok) throw new Error(`slack reply failed: ${data.error ?? 'unknown'}`);
}
