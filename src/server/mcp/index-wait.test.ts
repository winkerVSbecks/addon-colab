import { describe, expect, it } from 'vitest';

import { waitForIndexEntry } from './index-wait';

describe('waitForIndexEntry', () => {
  it('resolves true as soon as the index lists the id', async () => {
    let reads = 0;
    const listed = await waitForIndexEntry(
      async () => (++reads >= 3 ? ['a--a', 'colab-collection-new--collection'] : ['a--a']),
      'colab-collection-new--collection',
      { intervalMs: 1 },
    );
    expect(listed).toBe(true);
    expect(reads).toBe(3);
  });

  it('keeps trying after a failed read', async () => {
    let reads = 0;
    const listed = await waitForIndexEntry(
      async () => {
        if (++reads === 1) throw new Error('index not ready');
        return ['x'];
      },
      'x',
      { intervalMs: 1 },
    );
    expect(listed).toBe(true);
  });

  it('gives up with false after the timeout', async () => {
    const started = Date.now();
    expect(await waitForIndexEntry(async () => [], 'x', { timeoutMs: 40, intervalMs: 5 })).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
  });
});
