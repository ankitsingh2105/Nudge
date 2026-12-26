/**
 * Credential storage. Tokens go through Electron's safeStorage (macOS Keychain
 * / Windows DPAPI) — a desktop app writes to a normal user-readable file, so
 * plaintext tokens on disk would be the wrong default. Mirrors
 * digistay-desktop/session.ts.
 *
 * The pure validation lives in shared/creds-core.ts; this file is only the
 * encrypt/store/load wrapper. The store is created lazily so importing this
 * module never calls into Electron before app-ready.
 */
import { safeStorage } from 'electron';
import { JsonStore } from './store';
import { mergeCredentials, validateCredentials, validateInboxComplete } from '../shared/creds-core';
import type { ClickupInboxCreds, Credentials, CredsSaveResult } from '../shared/types';

interface Persisted extends Record<string, unknown> {
  /** base64 of the safeStorage-encrypted Credentials JSON. */
  creds?: string;
}

let store: JsonStore<Persisted> | null = null;
function getStore(): JsonStore<Persisted> {
  if (store === null) store = new JsonStore<Persisted>('nudge-creds');
  return store;
}

function encode(plain: string): string {
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(plain).toString('base64')
    : Buffer.from(plain, 'utf8').toString('base64');
}

function decode(raw: string): string {
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.decryptString(Buffer.from(raw, 'base64'))
    : Buffer.from(raw, 'base64').toString('utf8');
}

/** Validates then persists. Returns the validation result so callers can show errors. */
export function saveCredentials(input: Parameters<typeof validateCredentials>[0]): ReturnType<typeof validateCredentials> {
  // Merge over existing so saving just one field doesn't wipe the others.
  const result = validateCredentials(mergeCredentials(input, loadCredentials()));
  if (!result.ok) return result;
  getStore().set('creds', encode(JSON.stringify(result.value)));
  return result;
}

/**
 * Updates only the ClickUp inbox session block, keeping the existing primary
 * tokens. This is the re-auth path: when the inbox session expires, the user
 * re-pastes the four session fields without re-entering their Slack/ClickUp
 * tokens.
 */
export function updateInboxCreds(inbox: Partial<ClickupInboxCreds>): CredsSaveResult {
  const existing = loadCredentials();
  if (existing === null) return { ok: false, missing: ['slackToken', 'clickupToken'] };
  const result = validateInboxComplete(inbox);
  if (!result.ok) return { ok: false, missing: result.missing };
  getStore().set('creds', encode(JSON.stringify({ ...existing, clickupInbox: result.value })));
  return { ok: true };
}

export function loadCredentials(): Credentials | null {
  const raw = getStore().get('creds');
  if (!raw) return null;
  try {
    return JSON.parse(decode(raw)) as Credentials;
  } catch {
    // Keychain entry unreadable (restored backup, changed machine) — treat as
    // unconfigured rather than crashing on launch.
    return null;
  }
}

/** Whether replies can be sent (both tokens present). */
export function hasReplyCreds(): boolean {
  return loadCredentials() !== null;
}

/** Whether ClickUp mentions can be fetched (inbox session block present). */
export function hasInboxCreds(): boolean {
  return loadCredentials()?.clickupInbox != null;
}

/** A redacted view for the renderer — never the raw tokens. */
export function credsStatus(): { configured: boolean; inboxConfigured: boolean } {
  return { configured: hasReplyCreds(), inboxConfigured: hasInboxCreds() };
}
