import { describe, expect, it } from 'vitest';

import { DEFAULT_VIEWPORT_OPTIONS, type ViewportOption } from '../../viewports';
import { TEMPORARY_NAME_MIN_WIDTH, temporaryWidthLabel } from './TemporaryWidth';

describe('temporaryWidthLabel', () => {
  it('shows only the width when it is not a viewport', () => {
    expect(temporaryWidthLabel(333, DEFAULT_VIEWPORT_OPTIONS)).toEqual({
      width: '333 px',
      name: undefined,
      about: 'Temporary width 333 px, in this tab only; not saved',
    });
  });

  it('names the viewport on a story wide enough, and always in the spoken label', () => {
    const tablet = temporaryWidthLabel(834, DEFAULT_VIEWPORT_OPTIONS);
    expect(tablet.name).toBe('Tablet');
    expect(tablet.about).toBe('Temporary width 834 px, Tablet, in this tab only; not saved');
    const phone = temporaryWidthLabel(414, DEFAULT_VIEWPORT_OPTIONS);
    expect(phone.width).toBe('414 px');
    expect(phone.name).toBeUndefined();
    expect(phone.about).toContain('Large mobile');
  });

  it('has room for the name from TEMPORARY_NAME_MIN_WIDTH', () => {
    const options: ViewportOption[] = [{ key: 'wide', name: 'Wide', width: TEMPORARY_NAME_MIN_WIDTH, height: 800 }];
    const narrower: ViewportOption[] = [{ key: 'w', name: 'W', width: TEMPORARY_NAME_MIN_WIDTH - 1, height: 800 }];
    expect(temporaryWidthLabel(TEMPORARY_NAME_MIN_WIDTH, options).name).toBe('Wide');
    expect(temporaryWidthLabel(TEMPORARY_NAME_MIN_WIDTH - 1, narrower).name).toBeUndefined();
  });
});
