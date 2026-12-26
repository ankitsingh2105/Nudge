/**
 * The poll loop and its wiring. Resolves the Slack/ClickUp identities once,
 * binds the sources to the current credentials, runs pollOnce on a timer,
 * fires the onNotifs seam, and raises an OS notification for fresh items.
 *
 * Every source also keeps a SourceStatus (see shared/types). An empty feed is
 * ambiguous — "nobody wrote to you" and "the token is missing/dead/for another
 * workspace" look identical — so the panel shows the status next to the list
 * and every state change is written to nudge.log.
 *
 * The loop reads credentials and settings each tick, so saving new creds or
 * changing the interval is picked up without a restart.
 */
import { Notification as ElectronNotification } from 'electron';
import { pollOnce, shouldResolveIdentities } from './poller-core';
import { dropMutedChannels } from './notifications-core';
import type { PollSources, PollStore, PollResult } from './poller-core';
import { loadCredentials } from './creds';
import { fetchSlackNotifications, resolveSlackSelf } from './slack';
import type { SlackSelf } from './slack';
import { AssignedReader, ClickupApiError, fetchInboxMentions, listClickupTeams, liveAssignedPages, resolveClickupSelf } from './clickup';
import type { ClickupSelf, ClickupTeam } from './clickup';
import { liveMentionApi, MentionScanner } from './clickup-mentions';
import { getSettings } from './settings';
import { JsonStore } from './store';
import { log, logChange } from './log';
import { POLL_SECONDS_FLOOR, RECENT_WINDOW_MS } from '../shared/config';
import type { AppStatus, Credentials, HighWaterMarks, Notification, SourceStatus } from '../shared/types';

/** Drop everything from the Slack channels muted in settings — not shown, never rings. */
function withoutMutedChannels<T>(result: Notification[] | T): Notification[] | T {
  if (!Array.isArray(result)) return result;
  return dropMutedChannels(result, (getSettings().mutedSlackChannels ?? []).map((c) => c.id));
}

const EMPTY_MARKS: HighWaterMarks = { slack: null, clickup_mention: null, clickup_assigned: null };
const marksStore = new JsonStore<{ marks?: HighWaterMarks; seenAssigned?: string[] }>('nudge-marks');

const markStore: PollStore = {
  getMarks: () => ({ ...EMPTY_MARKS, ...(marksStore.get('marks') ?? {}) }),
  setMarks: (marks) => marksStore.set('marks', marks),
  getSeenAssigned: () => marksStore.get('seenAssigned') ?? null,
  setSeenAssigned: (ids) => marksStore.set('seenAssigned', ids),
};

/** Slack reads ~20 DM conversations per check, so it runs on a slower clock. */
const SLACK_MIN_GAP_MS = 45_000;
/** ClickUp allows 100 requests/min; a scan spends up to ~17 of them. */
const MENTIONS_MIN_GAP_MS = 30_000;
/**
 * Comment requests per mention scan. At one scan per 30s this stays under
 * ClickUp's 100 requests/minute with room for the task lists. It was 15, which
 * made the first read of a busy workspace (~230 changed tasks) take 12 minutes.
 */
const MENTIONS_SCAN_BUDGET = 35;

type NotifsListener = (fresh: Notification[], unread: number, reauth: PollResult['reauth']) => void;
let listener: NotifsListener | null = null;
export function onNotifs(fn: NotifsListener): void {
  listener = fn;
}

type StatusListener = (status: AppStatus) => void;
let statusListener: StatusListener | null = null;
export function onStatus(fn: StatusListener): void {
  statusListener = fn;
}

let timer: NodeJS.Timeout | null = null;

// The most recent merged feed, so the panel can ask for it on open without
// waiting for the next tick.
let lastAll: Notification[] = [];
export function getLastFeed(): Notification[] {
  return lastAll;
}

// --- Unread: what arrived since you last opened the panel ---
const unreadIds = new Set<string>();
let lastReauth: PollResult['reauth'] = { inbox: false, slack: false };

function unreadCount(): number {
  const live = new Set(lastAll.map((item) => item.id));
  for (const id of unreadIds) if (!live.has(id)) unreadIds.delete(id);
  return unreadIds.size;
}

/** Opening the panel reads everything: the badge count goes back to zero. */
export function markAllSeen(): void {
  if (unreadIds.size === 0) return;
  unreadIds.clear();
  listener?.([], 0, lastReauth);
}

// --- Status ---
function st(state: SourceStatus['state'], detail: string, count = 0): SourceStatus {
  return { state, detail, count, checkedAt: state === 'off' || state === 'pending' ? null : Date.now() };
}

let status: AppStatus = {
  slack: st('pending', 'checking…'),
  clickupAssigned: st('pending', 'checking…'),
  clickupMentions: st('pending', 'checking…'),
};

export function getStatus(): AppStatus {
  return status;
}

function setStatus(key: keyof AppStatus, next: SourceStatus): void {
  status = { ...status, [key]: next };
  logChange(key, `${next.state}: ${next.detail}${next.state === 'ok' ? ` (${next.count} items)` : ''}`);
}

/** Turn a thrown fetch error into one honest line for the user. */
function describe(err: unknown): { state: SourceStatus['state']; detail: string } {
  if (err instanceof ClickupApiError) {
    if (err.isAuth) return { state: 'reauth', detail: 'ClickUp rejected the API token — paste a new one' };
    if (err.isRateLimit) return { state: 'error', detail: 'ClickUp rate limit reached — retrying shortly' };
    return { state: 'error', detail: err.message };
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|network/i.test(message)) {
    return { state: 'error', detail: 'offline or cannot reach the service — retrying' };
  }
  return { state: 'error', detail: message };
}

const SLACK_AUTH = /invalid_auth|not_authed|account_inactive|token_revoked|token_expired/;

// --- Identities, cached until the credentials change ---
let slackSelf: SlackSelf | null = null;
let slackIdentityError: string | null = null;
let clickupSelf: ClickupSelf | null = null;
let clickupTeams: ClickupTeam[] = [];
let clickupIdentityError: unknown = null;
let resolvedFor: string | null = null;

// Per-credential state that must be rebuilt when the tokens change.
let scanner = new MentionScanner();
let assignedReader = new AssignedReader();
let slackCache: { at: number; result: Notification[] | { reauth: true } } | null = null;
let mentionsCache: { at: number; items: Notification[] } | null = null;

async function ensureIdentities(creds: Credentials): Promise<void> {
  // A blank token means that service is simply off — never resolve it, and it
  // must not hold back caching or block the other service.
  const needSlack = creds.slackToken.trim() !== '';
  const needClickup = creds.clickupToken.trim() !== '';
  const fingerprint = `${creds.slackToken}|${creds.clickupToken}`;
  const slackOk = () => !needSlack || slackSelf !== null;
  const clickupOk = () => !needClickup || clickupSelf !== null;

  if (!shouldResolveIdentities(resolvedFor, fingerprint, slackOk(), clickupOk())) return;

  // The credentials changed: drop everything derived from the old ones.
  if (resolvedFor !== fingerprint) {
    slackSelf = null;
    clickupSelf = null;
    clickupTeams = [];
    resolvedFor = null;
    scanner = new MentionScanner();
    assignedReader = new AssignedReader();
    slackCache = null;
    mentionsCache = null;
  }
  // Resolve only what is needed and still missing (a transient failure leaves it
  // null and retries next tick; a success is cached below).
  if (needSlack && slackSelf === null) {
    try {
      slackSelf = await resolveSlackSelf(creds.slackToken);
      slackIdentityError = null;
      log('slack', `identity resolved: @${slackSelf.handle}`);
    } catch (err) {
      slackSelf = null;
      slackIdentityError = err instanceof Error ? err.message : String(err);
    }
  }
  if (needClickup && clickupSelf === null) {
    try {
      clickupSelf = await resolveClickupSelf(creds.clickupToken);
      clickupTeams = await listClickupTeams(creds.clickupToken);
      clickupIdentityError = null;
      log('clickup', `identity resolved: ${clickupSelf.username}; workspaces: ${clickupTeams.map((t) => `${t.name} (${t.id})`).join(', ') || 'none'}`);
    } catch (err) {
      clickupSelf = null;
      clickupTeams = [];
      clickupIdentityError = err;
    }
  }
  // Cache once everything needed is satisfied, so a failed resolve is retried.
  if (slackOk() && clickupOk()) resolvedFor = fingerprint;
}

function workspaceLabel(): string {
  if (clickupTeams.length === 0) return 'no workspaces visible to this token';
  return clickupTeams.map((t) => t.name).join(', ');
}

/** The live ClickUp token, user id and workspaces, once resolved — for the search backfill. */
let clickupTokenInUse = '';
export function getClickupAuth(): { token: string; selfId: string; teamIds: string[] } | null {
  return clickupSelf !== null && clickupTokenInUse !== '' ? { token: clickupTokenInUse, selfId: String(clickupSelf.id), teamIds: clickupTeams.map((t) => t.id) } : null;
}

/** The live Slack token and identity, once resolved — for the search backfill. */
let slackTokenInUse = '';
export function getSlackAuth(): { token: string; self: SlackSelf } | null {
  return slackSelf !== null && slackTokenInUse !== '' ? { token: slackTokenInUse, self: slackSelf } : null;
}

function buildSources(creds: Credentials, force: boolean): PollSources {
  slackTokenInUse = creds.slackToken.trim();
  clickupTokenInUse = creds.clickupToken.trim();
  const slackOn = creds.slackToken.trim() !== '';
  const clickupOn = creds.clickupToken.trim() !== '';

  return {
    slack: async () => {
      if (!slackOn) {
        setStatus('slack', st('off', 'not connected — no Slack token saved'));
        return [];
      }
      if (slackSelf === null) {
        const why = slackIdentityError ?? 'could not verify the token';
        const auth = SLACK_AUTH.test(why);
        setStatus('slack', st(auth ? 'reauth' : 'error', auth ? `Slack rejected the token (${why.replace(/^.*failed: /, '')})` : describe(new Error(why)).detail));
        if (auth) return { reauth: true };
        throw new Error(why);
      }
      if (!force && slackCache !== null && Date.now() - slackCache.at < SLACK_MIN_GAP_MS) return withoutMutedChannels(slackCache.result);
      const problems: string[] = [];
      try {
        const result = await fetchSlackNotifications(creds.slackToken, slackSelf, (p) => problems.push(p));
        slackCache = { at: Date.now(), result };
        if (!Array.isArray(result)) {
          setStatus('slack', st('reauth', 'Slack rejected the token — paste a new one'));
        } else if (problems.length > 0) {
          const scope = problems.some((p) => p.includes('missing_scope')) ? ' — the token lacks a required scope' : '';
          setStatus('slack', st('error', `${problems.join('; ')}${scope}`, result.length));
        } else {
          setStatus('slack', st('ok', `connected as @${slackSelf.handle}`, result.length));
        }
        return withoutMutedChannels(result);
      } catch (err) {
        setStatus('slack', st(describe(err).state, describe(err).detail));
        throw err;
      }
    },

    assigned: async () => {
      if (!clickupOn) {
        setStatus('clickupAssigned', st('off', 'not connected — no ClickUp token saved'));
        return [];
      }
      if (clickupSelf === null) {
        const d = describe(clickupIdentityError ?? new Error('could not verify the token'));
        setStatus('clickupAssigned', st(d.state, d.detail));
        throw clickupIdentityError ?? new Error(d.detail);
      }
      try {
        const items = await assignedReader.read(
          liveAssignedPages(creds.clickupToken, clickupSelf.id),
          clickupTeams,
          Date.now(),
          force,
        );
        // Tasks found deep in the list are old work that was simply never read
        // before — not new assignments — so they must not ring as "fresh".
        const seen = markStore.getSeenAssigned();
        if (seen !== null && assignedReader.backlogIds.length > 0) {
          const known = new Set(seen);
          const add = assignedReader.backlogIds.map((id) => `clickup_assigned:${id}`).filter((id) => !known.has(id));
          if (add.length > 0) markStore.setSeenAssigned([...seen, ...add]);
        }
        setStatus('clickupAssigned', st('ok', `${clickupSelf.username} · workspace: ${workspaceLabel()}`, items.length));
        return items;
      } catch (err) {
        setStatus('clickupAssigned', st(describe(err).state, describe(err).detail));
        throw err;
      }
    },

    mentions: async () => {
      if (!clickupOn) {
        setStatus('clickupMentions', st('off', 'not connected — no ClickUp token saved'));
        return [];
      }
      if (clickupSelf === null) {
        const d = describe(clickupIdentityError ?? new Error('could not verify the token'));
        setStatus('clickupMentions', st(d.state, d.detail));
        throw clickupIdentityError ?? new Error(d.detail);
      }
      if (!force && mentionsCache !== null && Date.now() - mentionsCache.at < MENTIONS_MIN_GAP_MS) {
        return mentionsCache.items;
      }
      try {
        const items = await scanner.scan(
          liveMentionApi(creds.clickupToken),
          clickupSelf.id,
          clickupTeams,
          Date.now(),
          RECENT_WINDOW_MS,
          MENTIONS_SCAN_BUDGET,
        );
        mentionsCache = { at: Date.now(), items };
        const detail =
          scanner.pending > 0
            ? `reading recent comments — ${scanner.pending} tasks to go`
            : `watching comments in: ${workspaceLabel()}`;
        setStatus('clickupMentions', st('ok', detail, items.length));
        return items;
      } catch (err) {
        setStatus('clickupMentions', st(describe(err).state, describe(err).detail));
        // Keep showing what was already found; the scan resumes next time.
        if (mentionsCache === null) throw err;
        mentionsCache = { at: Date.now(), items: mentionsCache.items };
        return mentionsCache.items;
      }
    },

    inbox: async () => (creds.clickupInbox ? fetchInboxMentions(creds.clickupInbox) : { items: [] }),
  };
}

const SOURCE_LABEL: Record<Notification['source'], string> = {
  slack: 'Slack',
  clickup_mention: 'ClickUp mention',
  clickup_assigned: 'ClickUp · assigned to you',
};

function announce(fresh: Notification[]): void {
  if (fresh.length === 0 || !getSettings().osNotification) return;
  if (!ElectronNotification.isSupported()) return;
  const newest = fresh[0];
  const more = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : '';
  try {
    new ElectronNotification({
      title: `${SOURCE_LABEL[newest.source]} — ${newest.author}${more}`,
      subtitle: newest.title,
      body: newest.preview.slice(0, 180),
    }).show();
  } catch {
    // A missing notification centre must never break the poll.
  }
}

let running: Promise<void> | null = null;

async function runTick(force: boolean): Promise<void> {
  const creds = loadCredentials();
  if (creds === null) {
    const off = st('off', 'not connected');
    status = { slack: off, clickupAssigned: off, clickupMentions: off };
    lastAll = [];
    statusListener?.(status);
    listener?.([], 0, { inbox: false, slack: false });
    return;
  }
  await ensureIdentities(creds);
  const result = await pollOnce(buildSources(creds, force), markStore);
  // A source that failed this cycle keeps its last good items on screen rather
  // than blanking the list for one bad request.
  const keep = lastAll.filter(
    (item) =>
      (item.source === 'slack' && !result.ok.slack && !result.reauth.slack) ||
      (item.source === 'clickup_assigned' && !result.ok.assigned),
  );
  lastAll = keep.length > 0 ? [...result.all, ...keep].sort((a, b) => b.tsMs - a.tsMs) : result.all;
  lastReauth = result.reauth;
  for (const item of result.fresh) unreadIds.add(item.id);
  if (result.fresh.length > 0) log('poll', `fresh: ${result.fresh.map((n) => n.source).join(', ')}`);
  announce(result.fresh);
  statusListener?.(status);
  listener?.(result.fresh, unreadCount(), result.reauth);
}

/** One poll. Ticks never overlap: the mention scanner is stateful. */
function tick(force = false): Promise<void> {
  if (running !== null) return running;
  running = runTick(force)
    .catch((err: unknown) => log('poll', `tick failed: ${err instanceof Error ? err.message : String(err)}`))
    .finally(() => {
      running = null;
    });
  return running;
}

export function startPollLoop(): void {
  stopPollLoop();
  void tick(true);
  const seconds = Math.max(POLL_SECONDS_FLOOR, getSettings().pollSeconds);
  timer = setInterval(() => void tick(), seconds * 1000);
}

export function stopPollLoop(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

/** Re-resolve identities and restart — called after credentials change. */
export function restartPollLoop(): void {
  resolvedFor = null;
  startPollLoop();
}

/** Apply a new poll interval without re-resolving anything. */
export function reschedulePollLoop(): void {
  stopPollLoop();
  const seconds = Math.max(POLL_SECONDS_FLOOR, getSettings().pollSeconds);
  timer = setInterval(() => void tick(), seconds * 1000);
}

/**
 * A one-off poll now, without disturbing the timer. `force` skips the per-source
 * throttles — for an explicit "check now", not for every panel open.
 */
export async function pollNow(force = false): Promise<void> {
  if (running !== null) await running;
  await tick(force);
}
