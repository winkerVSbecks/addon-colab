import { describe, expect, it } from 'vitest';

import { isSettledPhase } from './story-settled';

describe('isSettledPhase', () => {
  it('is false while the story renders or plays', () => {
    for (const phase of ['preparing', 'loading', 'beforeEach', 'rendering', 'playing']) {
      expect(isSettledPhase(phase)).toBe(false);
    }
  });

  it('is true once the play function is done, the render ends or fails', () => {
    for (const phase of ['played', 'completed', 'afterEach', 'finished', 'aborted', 'errored']) {
      expect(isSettledPhase(phase)).toBe(true);
    }
  });
});
