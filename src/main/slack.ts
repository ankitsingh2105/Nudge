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
  /** The workspace id (T…), for links that open in Slack's web client. */
  teamId?: string;
}

/**
 * A link that opens the message in Slack in the browser, in its thread pane.
 * A permalink (…slack.com/archives/…) first shows "Launching DigiStay" and
 * waits for the Slack desktop app, which is not installed here.
 */
export function slackWebUrl(teamId: string, channel: string, threadTs: string): string {
  return `https://app.slack.com/client/${teamId}/${channel}/thread/${channel}-${threadTs}`;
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

/**
 * Messages that are never worth a notification, whoever posts them: the daily
 * "Attendance pending for today" roll-call that @-mentions the whole team.
 */
const MUTED_SLACK_TEXT = [/attendance pending for today/i];

export function isMutedSlackText(text: string): boolean {
  return MUTED_SLACK_TEXT.some((re) => re.test(text));
}

/** The user ids a message @-mentions, each once, in order. */
export function mentionedUserIds(text: string): string[] {
  const ids = [...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]);
  return [...new Set(ids)];
}

/**
 * Slack's markup as a person would read it: `<@U123>` → `@Priya`,
 * `<#C1|general>` → `#general`, `<url|label>` → `label`, `<!here>` → `@here`.
 * An id with no known name stays as `@U123` rather than vanishing.
 */
export function readableSlackText(text: string, names: Map<string, string>): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g, (_m, id: string, label?: string) => `@${names.get(id) ?? label ?? id}`)
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+\|([^>]*)>/g, '$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2')
    .replace(/<(https?:[^>]+)>/g, '$1');
}

/** A search match → Notification, or null if it is not a personal mention. */
export function mapMatchToNotification(match: SlackMatch, selfId: string): Notification | null {
  if (match.user === selfId) return null; // self-authored
  if (match.bot_id || match.subtype === 'bot_message') return null;
  if (!match.text.includes(`<@${selfId}>`)) return null; // require a real @-mention
  if (isBroadcastOnly(match.text, selfId)) return null;
  if (isMutedSlackText(match.text)) return null;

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
  if (isMutedSlackText(message.text)) return null;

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
  const data = await slackGet<SlackEnvelope & { user_id?: string; user?: string; team_id?: string }>(token, 'auth.test', {});
  if (!data.ok || !data.user_id) throw new Error(`slack auth.test failed: ${data.error ?? 'unknown'}`);
  return { id: data.user_id, handle: data.user ?? '', teamId: data.team_id };
}

/** Display names by Slack user id, so a DM reads "Priya", not "U04AB12CD". */
const nameCache = new Map<string, string>();

async function userName(token: string, userId: string | undefined): Promise<string | undefined> {
  if (!userId) return undefined;
  const cached = nameCache.get(userId);
  if (cached !== undefined) return cached;
  try {
    const data = await slackGet<
      SlackEnvelope & { user?: { real_name?: string; name?: string; profile?: { display_name?: string } } }
    >(token, 'users.info', { user: userId });
    if (!data.ok) return undefined; // e.g. missing users:read — fall back to the id
    const name = data.user?.profile?.display_name || data.user?.real_name || data.user?.name;
    if (name) nameCache.set(userId, name);
    return name;
  } catch {
    return undefined;
  }
}

/** How many DM conversations are read per check (each is one API call). */
const MAX_IMS = 20;

/**
 * Mentions + DMs for this user, newest-first-ish (the poller re-sorts). On a
 * rate-limit it backs off and returns what it has for the cycle rather than
 * throwing — one quiet poll beats a crash.
 *
 * `report` receives every NON-fatal failure (a missing scope, a Slack error
 * code). These used to be dropped, which made "the token is missing
 * search:read" indistinguishable from "nobody mentioned you".
 */
export async function fetchSlackNotifications(
  token: string,
  self: SlackSelf,
  report: (problem: string) => void = () => {},
): Promise<Notification[] | { reauth: true }> {
  const out: Notification[] = [];
  type Search = SlackEnvelope & { messages?: { matches?: SlackMatch[] } };

  // --- Mentions via search.messages. A mention is stored as `<@USERID>`, so
  // search for exactly that; fall back to the handle if it finds nothing. ---
  const queries = [`<@${self.id}>`, ...(self.handle ? [`@${self.handle}`] : [])];
  for (const query of queries) {
    const search = await slackGet<Search>(token, 'search.messages', { query, sort: 'timestamp', count: '30' });
    const kind = classifySlackError(search);
    if (kind === 'auth') return { reauth: true };
    if (kind === 'rate_limit') return out;
    if (kind === 'other') {
      report(`search.messages: ${search.error ?? 'failed'}`);
      break;
    }
    const before = out.length;
    for (const match of search.messages?.matches ?? []) {
      const n = mapMatchToNotification(match, self.id);
      if (n && !out.some((seen) => seen.id === n.id)) out.push(n);
    }
    if (out.length > before) break; // the first query that finds mentions is enough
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
  if (imsKind === 'other') {
    report(`conversations.list: ${ims.error ?? 'failed'}`);
    return out;
  }
  let historyProblem: string | null = null;
  for (const im of (ims.channels ?? []).slice(0, MAX_IMS)) {
    const history = await slackGet<SlackEnvelope & { messages?: SlackDmMessage[] }>(token, 'conversations.history', {
      channel: im.id,
      limit: '5',
    });
    const kind = classifySlackError(history);
    if (kind === 'rate_limit') break;
    if (kind !== 'ok') {
      historyProblem = `conversations.history: ${history.error ?? 'failed'}`;
      continue;
    }
    for (const message of history.messages ?? []) {
      if (mapDmToNotification(message, im.id, self.id) === null) continue;
      const n = mapDmToNotification(message, im.id, self.id, await userName(token, message.user ?? im.user));
      if (n) out.push(n);
    }
  }
  if (historyProblem !== null) report(historyProblem);

  // Names, not ids: "@Priya" instead of "<@U0A9FMHNEBY>", in the text and as
  // the author. Each id is looked up once and cached for the app's lifetime.
  const names = new Map<string, string>();
  const ids = new Set<string>();
  for (const n of out) {
    for (const id of mentionedUserIds(n.preview)) ids.add(id);
    if (/^[UW][A-Z0-9]{6,}$/.test(n.author)) ids.add(n.author);
  }
  for (const id of ids) {
    const name = await userName(token, id);
    if (name !== undefined) names.set(id, name);
  }
  return out.map((n) => ({
    ...n,
    preview: readableSlackText(n.preview, names),
    author: names.get(n.author) ?? n.author,
    openUrl:
      self.teamId !== undefined && n.reply?.kind === 'slack'
        ? slackWebUrl(self.teamId, n.reply.channel, n.reply.threadTs)
        : n.openUrl,
  }));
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
