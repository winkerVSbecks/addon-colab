// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { viewForKey } from './CollectionToolbar';

describe('viewForKey', () => {
  it('selects the next view with Right and Down, the previous with Left and Up', () => {
    expect(viewForKey('grid', 'ArrowRight')).toBe('rows');
    expect(viewForKey('grid', 'ArrowDown')).toBe('rows');
    expect(viewForKey('rows', 'ArrowLeft')).toBe('grid');
    expect(viewForKey('rows', 'ArrowUp')).toBe('grid');
  });
  it('goes Grid, Rows, Columns', () => {
    expect(viewForKey('rows', 'ArrowRight')).toBe('columns');
    expect(viewForKey('columns', 'ArrowLeft')).toBe('rows');
  });
  it('wraps at either end', () => {
    expect(viewForKey('columns', 'ArrowRight')).toBe('grid');
    expect(viewForKey('grid', 'ArrowLeft')).toBe('columns');
  });
  it('ignores other keys', () => expect(viewForKey('grid', 'Enter')).toBeNull());
});
