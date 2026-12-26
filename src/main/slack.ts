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
    .replace(/<mailto:[^|>]+\|([^>]+)>/g, '$1')
    .replace(/<mailto:([^>]+)>/g, '$1')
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
  title = 'Direct message',
): Notification | null {
  if (message.user === selfId) return null;
  if (message.bot_id || message.subtype) return null; // bots and join/leave/system
  if (isMutedSlackText(message.text)) return null;

  const reply: ReplyTarget = { kind: 'slack', channel: channelId, threadTs: message.thread_ts ?? message.ts };
  return {
    id: `slack:${channelId}:${message.ts}`,
    source: 'slack',
    title,
    preview: message.text,
    author: authorName ?? message.user ?? title,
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

/** A DM or group DM with a message in this window is read on every check. */
const DM_HOT_MS = 3 * 24 * 60 * 60_000;
const DM_HOT_MAX = 25;
/** The quiet ones are read in turns, this many per check (each is one API call). */
const DM_COLD_PER_CHECK = 30;

/**
 * Which conversations to read this check. Slack lists DMs in no useful order
 * and one history call per DM is the only way to see new messages, so reading
 * "the first 20" silently ignored everyone further down the list. Instead:
 * conversations active in the last 3 days every time, and the rest in turns,
 * so every DM is looked at within a few checks.
 */
export function pickDmsToRead(
  ids: string[],
  lastSeenMs: ReadonlyMap<string, number>,
  cursor: number,
  now: number,
): { read: string[]; nextCursor: number } {
  const hot = ids
    .filter((id) => now - (lastSeenMs.get(id) ?? 0) < DM_HOT_MS)
    .sort((a, b) => (lastSeenMs.get(b) ?? 0) - (lastSeenMs.get(a) ?? 0))
    .slice(0, DM_HOT_MAX);
  const cold = ids.filter((id) => !hot.includes(id));
  if (cold.length === 0) return { read: hot, nextCursor: 0 };
  const start = cursor % cold.length;
  const take = Math.min(DM_COLD_PER_CHECK, cold.length);
  const turn = Array.from({ length: take }, (_, i) => cold[(start + i) % cold.length]);
  return { read: [...hot, ...turn], nextCursor: (start + take) % cold.length };
}

/** Newest message time per DM, and where the next turn of quiet DMs starts. */
const dmLastSeenMs = new Map<string, number>();
let dmCursor = 0;
/** DMs Slack says are gone (left group, deactivated person): skipped from then on. */
const deadDms = new Set<string>();
/** The missing group-DM scope is said once, not on every check. */
let mpimScopeReported = false;

type SlackConversation = { id: string; user?: string; is_mpim?: boolean };

/** Every DM (and group DM, when the token may read them) — up to 600. */
async function listDms(
  token: string,
  report: (problem: string) => void,
): Promise<SlackConversation[] | { reauth: true } | 'rate_limit' | null> {
  let types = 'im,mpim';
  const all: SlackConversation[] = [];
  let cursor = '';
  for (let page = 0; page < 3; page += 1) {
    const res = await slackGet<SlackEnvelope & { channels?: SlackConversation[]; response_metadata?: { next_cursor?: string } }>(
      token,
      'conversations.list',
      { types, limit: '200', exclude_archived: 'true', ...(cursor ? { cursor } : {}) },
    );
    const kind = classifySlackError(res);
    if (kind === 'auth') return { reauth: true };
    if (kind === 'rate_limit') return all.length > 0 ? all : 'rate_limit';
    if (kind === 'other') {
      // No group-DM scope on this token: keep the one-to-one DMs and say what to add.
      if (res.error === 'missing_scope' && types !== 'im' && page === 0) {
        if (!mpimScopeReported) report('group DMs need the mpim:read and mpim:history user scopes');
        mpimScopeReported = true;
        types = 'im';
        page -= 1;
        continue;
      }
      report(`conversations.list: ${res.error ?? 'failed'}`);
      return all.length > 0 ? all : null;
    }
    all.push(...(res.channels ?? []));
    cursor = res.response_metadata?.next_cursor ?? '';
    if (!cursor) break;
  }
  return all;
}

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

  // --- DMs and group DMs via conversations.list + conversations.history ---
  const dms = await listDms(token, report);
  if (dms === 'rate_limit' || dms === null) return out;
  if (!Array.isArray(dms)) return dms;
  const byId = new Map(dms.filter((c) => !deadDms.has(c.id)).map((c) => [c.id, c]));
  const pick = pickDmsToRead([...byId.keys()], dmLastSeenMs, dmCursor, Date.now());
  dmCursor = pick.nextCursor;
  let historyProblem: string | null = null;
  for (const id of pick.read) {
    const conv = byId.get(id);
    if (conv === undefined) continue;
    const history = await slackGet<SlackEnvelope & { messages?: SlackDmMessage[] }>(token, 'conversations.history', {
      channel: id,
      limit: '5',
    });
    const kind = classifySlackError(history);
    if (kind === 'rate_limit') break;
    if (history.error === 'channel_not_found') {
      // Listed but unreadable — a group you left or a deactivated person. Not a fault.
      deadDms.add(id);
      continue;
    }
    if (kind !== 'ok') {
      historyProblem = `conversations.history: ${history.error ?? 'failed'}`;
      continue;
    }
    const newest = history.messages?.[0];
    if (newest !== undefined) dmLastSeenMs.set(id, tsToMs(newest.ts));
    const title = conv.is_mpim ? 'Group message' : 'Direct message';
    for (const message of history.messages ?? []) {
      if (mapDmToNotification(message, id, self.id) === null) continue;
      const author = await userName(token, message.user ?? conv.user);
      const n = mapDmToNotification(message, id, self.id, author, title);
      if (n) out.push(n);
    }
  }
  if (historyProblem !== null) report(historyProblem);
  return polishSlackItems(token, self, out);
}

/**
 * Names, not ids: "@Priya" instead of "<@U0A9FMHNEBY>", in the text and as
 * the author, and a web link that opens the thread. Each id is looked up once
 * and cached for the app's lifetime.
 */
async function polishSlackItems(token: string, self: SlackSelf, out: Notification[]): Promise<Notification[]> {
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

/**
 * Smart search history: every mention, DM and group DM since `sinceMs`, read
 * slowly (one call every ~1.5 s, waiting out rate limits) so it never starves
 * the live checks. Items arrive in batches through `onBatch`.
 */
export async function backfillSlack(
  token: string,
  self: SlackSelf,
  sinceMs: number,
  onBatch: (items: Notification[]) => void,
  progress: (step: string) => void,
): Promise<void> {
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const call = async <T extends SlackEnvelope>(method: string, params: Record<string, string>): Promise<T> => {
    for (let tries = 0; ; tries += 1) {
      const res = await slackGet<T>(token, method, params);
      if (res.error !== 'ratelimited' || tries >= 5) return res;
      await pause(30_000);
    }
  };

  // Mentions: search pages back until older than sinceMs.
  type Search = SlackEnvelope & { messages?: { matches?: SlackMatch[]; paging?: { pages?: number } } };
  for (let page = 1; page <= 30; page += 1) {
    const res = await call<Search>('search.messages', { query: `<@${self.id}>`, sort: 'timestamp', count: '100', page: String(page) });
    if (!res.ok) break;
    const matches = res.messages?.matches ?? [];
    const items = matches
      .map((m) => mapMatchToNotification(m, self.id))
      .filter((n): n is Notification => n !== null && n.tsMs >= sinceMs);
    if (items.length > 0) onBatch(await polishSlackItems(token, self, items));
    progress(`Slack mentions · page ${page}`);
    const oldest = matches.length > 0 ? tsToMs(matches[matches.length - 1].ts) : 0;
    if (matches.length === 0 || oldest < sinceMs || page >= (res.messages?.paging?.pages ?? 1)) break;
    await pause(1500);
  }

  // DMs and group DMs: each conversation's history since sinceMs.
  const dms = await listDms(token, () => {});
  if (!Array.isArray(dms)) return;
  for (const [i, conv] of dms.entries()) {
    if (deadDms.has(conv.id)) continue;
    const title = conv.is_mpim ? 'Group message' : 'Direct message';
    let cursor = '';
    for (let page = 0; page < 10; page += 1) {
      const res = await call<SlackEnvelope & { messages?: SlackDmMessage[]; response_metadata?: { next_cursor?: string } }>(
        'conversations.history',
        { channel: conv.id, oldest: String(Math.floor(sinceMs / 1000)), limit: '200', ...(cursor ? { cursor } : {}) },
      );
      if (!res.ok) break;
      const items: Notification[] = [];
      for (const message of res.messages ?? []) {
        if (mapDmToNotification(message, conv.id, self.id) === null) continue;
        const n = mapDmToNotification(message, conv.id, self.id, await userName(token, message.user ?? conv.user), title);
        if (n) items.push(n);
      }
      if (items.length > 0) onBatch(await polishSlackItems(token, self, items));
      cursor = res.response_metadata?.next_cursor ?? '';
      await pause(1200);
      if (!cursor) break;
    }
    progress(`Slack DMs · ${i + 1} of ${dms.length}`);
  }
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
