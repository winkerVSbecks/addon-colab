import { afterEach, describe, expect, it, vi } from 'vitest';

import { isCollectionParked, onCollectionShown, setCollectionParked } from './parked';

afterEach(() => setCollectionParked(false));

describe('parked', () => {
  it('says whether the page is parked', () => {
    expect(isCollectionParked()).toBe(false);
    setCollectionParked(true);
    expect(isCollectionParked()).toBe(true);
    setCollectionParked(false);
    expect(isCollectionParked()).toBe(false);
  });

  it('tells listeners when a parked page is shown again, and only then', () => {
    const shown = vi.fn();
    const off = onCollectionShown(shown);
    setCollectionParked(false);
    expect(shown).not.toHaveBeenCalled();
    setCollectionParked(true);
    setCollectionParked(true);
    expect(shown).not.toHaveBeenCalled();
    setCollectionParked(false);
    expect(shown).toHaveBeenCalledTimes(1);
    setCollectionParked(false);
    expect(shown).toHaveBeenCalledTimes(1);

    off();
    setCollectionParked(true);
    setCollectionParked(false);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('does not tell listeners when told not to (another page replaces the parked one)', () => {
    const shown = vi.fn();
    const off = onCollectionShown(shown);
    setCollectionParked(true);
    setCollectionParked(false, { notify: false });
    expect(shown).not.toHaveBeenCalled();
    expect(isCollectionParked()).toBe(false);
    off();
  });
});
