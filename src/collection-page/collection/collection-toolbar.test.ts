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
  it('goes Grid, Rows, Columns, Canvas', () => {
    expect(viewForKey('rows', 'ArrowRight')).toBe('columns');
    expect(viewForKey('columns', 'ArrowLeft')).toBe('rows');
    expect(viewForKey('columns', 'ArrowRight')).toBe('canvas');
    expect(viewForKey('canvas', 'ArrowLeft')).toBe('columns');
  });
  it('wraps at either end', () => {
    expect(viewForKey('canvas', 'ArrowRight')).toBe('grid');
    expect(viewForKey('grid', 'ArrowLeft')).toBe('canvas');
  });
  it('ignores other keys', () => expect(viewForKey('grid', 'Enter')).toBeNull());
});
