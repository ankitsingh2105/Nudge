import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

/*
 * Unit tests run against the pure modules only — mappers, merge/diff, reply
 * builders, reducers. Nothing here touches Electron, so the default node
 * environment is right and no electron mock is needed. The @shared alias
 * mirrors tsconfig/electron.vite so test imports resolve the same way.
 */
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
