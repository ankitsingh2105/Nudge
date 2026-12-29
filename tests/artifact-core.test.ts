import { describe, expect, test } from 'vitest';
import { addArtifact, claudeAppLink, editArtifact, linkHost, normalizeLink } from '../src/shared/artifact-core';
import type { Artifact } from '../src/shared/types';

describe('normalizeLink', () => {
  test('keeps a full https link as it is', () => {
    expect(normalizeLink(' https://claude.ai/public/artifacts/abc-123 ')).toBe('https://claude.ai/public/artifacts/abc-123');
  });

  test('a link pasted without https:// gets it', () => {
    expect(normalizeLink('claude.ai/public/artifacts/abc')).toBe('https://claude.ai/public/artifacts/abc');
  });

  test('refuses what a click must not launch, and what is not a link', () => {
    expect(normalizeLink('javascript:alert(1)')).toBeNull();
    expect(normalizeLink('file:///etc/passwd')).toBeNull();
    expect(normalizeLink('just some words')).toBeNull();
    expect(normalizeLink('notalink')).toBeNull();
    expect(normalizeLink('')).toBeNull();
  });
});

describe('artifact list', () => {
  const one: Artifact = { id: 'a', title: 'Pricing dashboard', url: 'https://claude.ai/public/artifacts/a', createdAt: 1 };

  test('a new link goes to the top', () => {
    const next = addArtifact([one], 'b', 'Sprint report', 'https://claude.ai/public/artifacts/b', 2) as Artifact[];
    expect(next.map((a) => a.id)).toEqual(['b', 'a']);
    expect(next[0]).toEqual({ id: 'b', title: 'Sprint report', url: 'https://claude.ai/public/artifacts/b', createdAt: 2 });
  });

  test('with no title, the site name stands in', () => {
    const next = addArtifact([], 'b', '   ', 'https://www.figma.com/file/xyz', 2) as Artifact[];
    expect(next[0].title).toBe('figma.com');
  });

  test('a link that cannot be opened is not saved', () => {
    expect(addArtifact([one], 'b', 'Bad', 'javascript:alert(1)', 2)).toBeNull();
  });

  test('editing changes only that link, and keeps its place and date', () => {
    const two: Artifact = { id: 'b', title: 'Other', url: 'https://example.com/', createdAt: 2 };
    const next = editArtifact([two, one], 'a', 'Pricing v2', 'claude.ai/public/artifacts/a2') as Artifact[];
    expect(next).toEqual([two, { id: 'a', title: 'Pricing v2', url: 'https://claude.ai/public/artifacts/a2', createdAt: 1 }]);
    expect(editArtifact([one], 'a', 'x', 'nope')).toBeNull();
  });

  test('linkHost gives the site without www', () => {
    expect(linkHost('https://www.github.com/a/b')).toBe('github.com');
    expect(linkHost('garbage')).toBe('');
  });
});

describe('claudeAppLink', () => {
  test('a claude.ai page becomes the same page in the Claude app', () => {
    expect(claudeAppLink('https://claude.ai/artifact/5hXx')).toBe('claude://claude.ai/artifact/5hXx');
    expect(claudeAppLink('https://claude.ai/chat/0d7c1f9e-1111-4222-9333-444455556666')).toBe(
      'claude://claude.ai/chat/0d7c1f9e-1111-4222-9333-444455556666',
    );
    expect(claudeAppLink('https://claude.ai/code/session_01abc?x=1')).toBe('claude://claude.ai/code/session_01abc?x=1');
  });

  test('other sites, and look-alikes, stay in the browser', () => {
    expect(claudeAppLink('https://github.com/a/b')).toBeNull();
    expect(claudeAppLink('https://claude.ai.evil.com/chat/x')).toBeNull();
    expect(claudeAppLink('http://claude.ai/chat/x')).toBeNull();
    expect(claudeAppLink('not a link')).toBeNull();
  });
});
