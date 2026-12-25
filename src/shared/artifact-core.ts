/**
 * Saved links ("artifacts"), the pure part: tidying what was typed into a link
 * that can be opened, and the list edits. The store lives in main/artifacts.ts.
 */
import type { Artifact } from './types';

/**
 * What was pasted → an openable link, or null. A bare `claude.ai/…` gets
 * https:// in front; only http(s) links are kept, because these are opened in
 * the browser with one click.
 */
export function normalizeLink(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '' || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.hostname.includes('.') || url.hostname === 'localhost' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The site a link points at, for the line under the title. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Add a link, newest first. A blank title falls back to the site name. Returns null for a link that cannot be opened. */
export function addArtifact(list: Artifact[], id: string, title: string, link: string, now: number): Artifact[] | null {
  const url = normalizeLink(link);
  if (url === null) return null;
  return [{ id, title: title.trim() || linkHost(url), url, createdAt: now }, ...list];
}

/** Change a saved link's title and/or address. Returns null when the new address cannot be opened. */
export function editArtifact(list: Artifact[], id: string, title: string, link: string): Artifact[] | null {
  const url = normalizeLink(link);
  if (url === null) return null;
  return list.map((a) => (a.id === id ? { ...a, title: title.trim() || linkHost(url), url } : a));
}
