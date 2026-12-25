/**
 * A small append-only log in userData (`pulse.log`).
 *
 * Pulse used to swallow every poll failure, which made "nothing shows up"
 * impossible to diagnose. Each source now records what it did here. Never log a
 * token or a message body — only states, counts and error codes.
 */
import { app } from 'electron';
import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 512 * 1024;
let file: string | null = null;

function target(): string {
  if (file === null) file = join(app.getPath('userData'), 'pulse.log');
  return file;
}

export function logPath(): string {
  return target();
}

export function log(scope: string, message: string): void {
  try {
    const path = target();
    if (existsSync(path) && statSync(path).size > MAX_BYTES) renameSync(path, `${path}.1`);
    appendFileSync(path, `${new Date().toISOString()} [${scope}] ${message}\n`, 'utf8');
  } catch {
    // Logging must never break the app.
  }
}

/** Log a line only when it differs from the last one for that key (no poll spam). */
const last = new Map<string, string>();
export function logChange(scope: string, message: string): void {
  if (last.get(scope) === message) return;
  last.set(scope, message);
  log(scope, message);
}
