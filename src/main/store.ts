/**
 * A minimal synchronous JSON store in the app's userData directory.
 *
 * Copied from digistay-desktop: electron-store is ESM-only while the main
 * process bundles to CommonJS, and the surface needed here is three methods.
 * Payloads are a few hundred bytes written on setup or once a poll, so
 * whole-file synchronous writes are a fine trade.
 */
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Path of a data file in userData. Files used to be named `pulse-*` (the app's
 * old name); the first time a `nudge-*` file is asked for, its old-named
 * counterpart is renamed to it, so nothing saved is lost.
 */
export function dataPath(fileName: string): string {
  const dir = app.getPath('userData');
  const path = join(dir, fileName);
  const old = join(dir, fileName.replace(/^nudge/, 'pulse'));
  if (old !== path && !existsSync(path) && existsSync(old)) {
    try {
      renameSync(old, path);
    } catch {
      return old; // could not rename: keep using the old file rather than start empty
    }
  }
  return path;
}

export class JsonStore<T extends Record<string, unknown>> {
  private readonly file: string;
  private cache: Partial<T> | null = null;

  constructor(name: string) {
    this.file = dataPath(`${name}.json`);
  }

  private read(): Partial<T> {
    if (this.cache !== null) return this.cache;
    try {
      this.cache = existsSync(this.file)
        ? (JSON.parse(readFileSync(this.file, 'utf8')) as Partial<T>)
        : {};
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  private write(data: Partial<T>): void {
    this.cache = data;
    const dir = dirname(this.file);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(this.file, JSON.stringify(data, null, 2), 'utf8');
  }

  get<K extends keyof T>(key: K): T[K] | undefined {
    return this.read()[key];
  }

  set<K extends keyof T>(key: K, value: T[K]): void {
    this.write({ ...this.read(), [key]: value });
  }

  delete<K extends keyof T>(key: K): void {
    const next = { ...this.read() };
    delete next[key];
    this.write(next);
  }
}
