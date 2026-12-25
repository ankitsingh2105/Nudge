/**
 * The user's saved links ("artifacts"): a title and an address each, kept in
 * `pulse-artifacts.json`. Nothing is fetched — they are only ever opened in the
 * browser when clicked. The rules live in shared/artifact-core.ts.
 */
import { randomUUID } from 'node:crypto';
import { JsonStore } from './store';
import { addArtifact, editArtifact } from '../shared/artifact-core';
import type { Artifact } from '../shared/types';

const store = new JsonStore<{ artifacts?: Artifact[] }>('pulse-artifacts');

export type ArtifactResult = { ok: true; artifacts: Artifact[] } | { ok: false; error: string };

const BAD_LINK = 'that is not a link Pulse can open — paste the full address';

export function listArtifacts(): Artifact[] {
  const saved = store.get('artifacts');
  return Array.isArray(saved) ? saved : [];
}

export function addArtifactLink(title: string, link: string): ArtifactResult {
  const next = addArtifact(listArtifacts(), randomUUID(), String(title ?? ''), String(link ?? ''), Date.now());
  if (next === null) return { ok: false, error: BAD_LINK };
  store.set('artifacts', next);
  return { ok: true, artifacts: next };
}

export function editArtifactLink(id: string, title: string, link: string): ArtifactResult {
  const next = editArtifact(listArtifacts(), id, String(title ?? ''), String(link ?? ''));
  if (next === null) return { ok: false, error: BAD_LINK };
  store.set('artifacts', next);
  return { ok: true, artifacts: next };
}

export function deleteArtifactLink(id: string): Artifact[] {
  const next = listArtifacts().filter((a) => a.id !== id);
  store.set('artifacts', next);
  return next;
}
