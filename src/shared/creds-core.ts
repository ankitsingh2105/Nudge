/**
 * Credential validation — pure, no Electron. Lives in shared/ so both the
 * main-process store (creds.ts) and the unit tests can use it without pulling
 * in safeStorage. The two tokens are required; the inbox block is all-or-
 * nothing and optional.
 */
import type { Credentials, ClickupInboxCreds, CredentialsInput } from './types';

export type ValidateResult =
  | { ok: true; value: Credentials }
  | { ok: false; missing: string[] };

function clean(value: string | undefined): string {
  return (value ?? '').trim();
}

/** Returns the inbox block only when all session fields are present. */
function normalizeInbox(inbox: Partial<ClickupInboxCreds> | null | undefined): ClickupInboxCreds | null {
  if (!inbox) return null;
  const host = clean(inbox.host);
  const workspaceId = clean(inbox.workspaceId);
  const authorization = clean(inbox.authorization);
  const csrf = clean(inbox.csrf);
  const sessionId = clean(inbox.sessionId);
  if (!host || !workspaceId || !authorization || !csrf || !sessionId) return null;
  return { host, workspaceId, authorization, csrf, sessionId };
}

export type InboxValidateResult =
  | { ok: true; value: ClickupInboxCreds }
  | { ok: false; missing: string[] };

/** Validates a complete inbox block for the inbox-only re-auth flow. */
export function validateInboxComplete(inbox: Partial<ClickupInboxCreds>): InboxValidateResult {
  const value: ClickupInboxCreds = {
    host: clean(inbox.host),
    workspaceId: clean(inbox.workspaceId),
    authorization: clean(inbox.authorization),
    csrf: clean(inbox.csrf),
    sessionId: clean(inbox.sessionId),
  };
  const missing = (Object.keys(value) as (keyof ClickupInboxCreds)[]).filter((k) => !value[k]);
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, value };
}

/**
 * Merge a setup-form submission over the existing stored credentials: a blank
 * token keeps whatever was saved, so you can add Slack later without re-typing
 * ClickUp (and vice-versa). A complete inbox block in the input replaces the
 * stored one; anything less keeps the stored inbox.
 */
export function mergeCredentials(input: CredentialsInput, existing: Credentials | null): CredentialsInput {
  const inbox = validateInboxComplete(input.clickupInbox ?? {});
  return {
    slackToken: clean(input.slackToken) || existing?.slackToken || '',
    clickupToken: clean(input.clickupToken) || existing?.clickupToken || '',
    clickupInbox: inbox.ok ? inbox.value : (existing?.clickupInbox ?? null),
  };
}

export function validateCredentials(input: CredentialsInput): ValidateResult {
  const slackToken = clean(input.slackToken);
  const clickupToken = clean(input.clickupToken);

  // At least one service is enough — connect Slack, ClickUp, or both.
  if (!slackToken && !clickupToken) return { ok: false, missing: ['slackToken', 'clickupToken'] };

  return {
    ok: true,
    value: { slackToken, clickupToken, clickupInbox: normalizeInbox(input.clickupInbox) },
  };
}
