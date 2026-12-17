import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // CI runners occasionally stall file system calls for several seconds (seen in afterEach's
    // rm in two test files at once), so give tests and hooks room before calling them hung.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
