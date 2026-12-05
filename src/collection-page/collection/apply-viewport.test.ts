import { describe, expect, it } from 'vitest';

import type { StoryItem } from '../../collection-file';
import { DEFAULT_VIEWPORT_OPTIONS, type OwnViewport } from '../../viewports';
import { rendersEverywhere, viewportToApply } from './apply-viewport';

const options = DEFAULT_VIEWPORT_OPTIONS;
const item = (id: string, viewport?: StoryItem['viewport']): StoryItem =>
  ({ id, storyId: `story-${id}`, ...(viewport ? { viewport } : {}) }) as StoryItem;
const own = (entries: Record<string, OwnViewport> = {}) =>
  new Map(Object.entries(entries).map(([id, viewport]) => [`story-${id}`, viewport]));

describe('viewportToApply', () => {
  it("takes the story's own choice, else the collection's, else Auto", () => {
    expect(viewportToApply(item('a', { width: 600 }), { own: own(), collection: { name: 'tablet' }, options })).toEqual(
      { width: 600 },
    );
    expect(viewportToApply(item('a'), { own: own(), collection: { name: 'tablet' }, options })).toEqual({
      name: 'tablet',
    });
    expect(viewportToApply(item('a'), { own: own(), collection: undefined, options })).toBeNull();
  });

  it("takes a story file's viewport by name when the option matches it, else as a width", () => {
    const context = { collection: { name: 'tablet' }, options };
    expect(
      viewportToApply(item('a'), {
        ...context,
        own: own({ a: { key: 'mobile1', label: 'Small mobile', width: 320 } }),
      }),
    ).toEqual({ name: 'mobile1' });
    expect(
      viewportToApply(item('a'), {
        ...context,
        own: own({ a: { key: 'mobile1', label: 'Small mobile (rotated)', width: 568 } }),
      }),
    ).toEqual({ width: 568 });
  });
});

describe('rendersEverywhere', () => {
  const context = { own: own(), collection: { name: 'tablet' } as const, options };

  it('is true only when no story would render differently', () => {
    expect(rendersEverywhere({ name: 'tablet' }, [item('a'), item('b')], context)).toBe(true);
    expect(rendersEverywhere({ name: 'tablet' }, [item('a'), item('b', { name: 'mobile1' })], context)).toBe(false);
    expect(rendersEverywhere(null, [item('a')], context)).toBe(false);
    // A story's own choice equal to the new collection viewport renders the same.
    expect(rendersEverywhere({ name: 'mobile1' }, [item('a', { name: 'mobile1' })], context)).toBe(true);
  });

  it('ignores stories whose story file sets a viewport: they keep it', () => {
    const fixed = { ...context, own: own({ b: { key: 'mobile1', label: 'Small mobile', width: 320 } }) };
    expect(rendersEverywhere({ name: 'tablet' }, [item('a'), item('b')], fixed)).toBe(true);
  });
});
