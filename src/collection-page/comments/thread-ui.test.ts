// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { MAX_MESSAGE_LENGTH } from '../../collection-file';
import { lengthHint } from './thread-ui';

describe('lengthHint', () => {
  it('says nothing well under the limit', () => {
    expect(lengthHint('')).toBeNull();
    expect(lengthHint('a'.repeat(8999))).toBeNull();
  });

  it('counts from 90% of the limit, trimmed as the message is saved', () => {
    expect(lengthHint('a'.repeat(9000))).toEqual({ over: false, message: '9,000 / 10,000' });
    expect(lengthHint(`  ${'a'.repeat(MAX_MESSAGE_LENGTH)}\n\n`)).toEqual({ over: false, message: '10,000 / 10,000' });
  });

  it('says by how much a message is over the limit', () => {
    expect(lengthHint('a'.repeat(MAX_MESSAGE_LENGTH + 1))).toEqual({
      over: true,
      message: '1 character over the 10,000 limit',
    });
    expect(lengthHint('a'.repeat(12_345))?.message).toBe('2,345 characters over the 10,000 limit');
  });
});
