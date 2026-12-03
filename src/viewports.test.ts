import { MINIMAL_VIEWPORTS as STORYBOOK_MINIMAL_VIEWPORTS } from 'storybook/viewport';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_VIEWPORT_OPTIONS,
  MINIMAL_VIEWPORTS,
  type ViewportOption,
  choiceViewport,
  ownViewport,
  parseViewportInput,
  pixels,
  resolveStoryViewport,
  viewportGlobalsParam,
  viewportOptions,
} from './viewports';

const PROJECT = {
  phone: { name: 'Phone', styles: { width: '375px', height: '667px' }, type: 'mobile' },
  wide: { name: 'Wide', styles: { width: '1440px', height: '100%' }, type: 'desktop' },
  fluid: { name: 'Fluid', styles: { width: '100%', height: '100%' } },
};
const options: ViewportOption[] = viewportOptions(PROJECT);

describe('the viewport list', () => {
  it("copies Storybook's default list exactly", () => {
    expect(MINIMAL_VIEWPORTS).toEqual(STORYBOOK_MINIMAL_VIEWPORTS);
  });

  it("is Storybook's defaults when the project configures none", () => {
    expect(DEFAULT_VIEWPORT_OPTIONS.map((option) => option.key)).toEqual(['mobile1', 'mobile2', 'tablet', 'desktop']);
    expect(DEFAULT_VIEWPORT_OPTIONS[0]).toEqual({
      key: 'mobile1',
      name: 'Small mobile',
      width: 320,
      height: 568,
      type: 'mobile',
    });
    expect(viewportOptions({})).toEqual(DEFAULT_VIEWPORT_OPTIONS);
    expect(viewportOptions(null)).toEqual(DEFAULT_VIEWPORT_OPTIONS);
  });

  it("is the project's own list, in order, leaving out viewports without a pixel width", () => {
    expect(options).toEqual([
      { key: 'phone', name: 'Phone', width: 375, height: 667, type: 'mobile' },
      { key: 'wide', name: 'Wide', width: 1440, type: 'desktop' },
    ]);
  });

  it('reads pixel lengths only', () => {
    expect(pixels('320px')).toBe(320);
    expect(pixels('320')).toBe(320);
    expect(pixels(320)).toBe(320);
    expect(pixels('100%')).toBeUndefined();
    expect(pixels('50vw')).toBeUndefined();
    expect(pixels('0px')).toBeUndefined();
  });
});

describe("a story's own viewport (Storybook's viewport global)", () => {
  it('resolves a named viewport, as an object or a string', () => {
    expect(ownViewport({ value: 'phone' }, PROJECT)).toEqual({ key: 'phone', label: 'Phone', width: 375, height: 667 });
    expect(ownViewport('mobile1', undefined)).toEqual({
      key: 'mobile1',
      label: 'Small mobile',
      width: 320,
      height: 568,
    });
  });

  it('swaps width and height when rotated', () => {
    expect(ownViewport({ value: 'phone', isRotated: true }, PROJECT)).toMatchObject({
      label: 'Phone (rotated)',
      width: 667,
      height: 375,
    });
  });

  it("falls back to the first option for an unknown name, as Storybook's toolbar does", () => {
    expect(ownViewport({ value: 'gone' }, PROJECT)).toMatchObject({ key: 'phone', width: 375 });
  });

  it('reads a size value in pixels', () => {
    expect(ownViewport({ value: '390-844' }, PROJECT)).toEqual({ label: '390px', width: 390, height: 844 });
    expect(ownViewport({ value: '390px-100pct' }, PROJECT)).toEqual({ label: '390px', width: 390 });
    expect(ownViewport({ value: '10-10' }, PROJECT)).toMatchObject({ width: 40, height: 40 });
  });

  it('has none when unset, responsive, not in pixels, or the viewport feature is disabled', () => {
    expect(ownViewport(undefined, PROJECT)).toBeUndefined();
    expect(ownViewport({ value: undefined, isRotated: false }, PROJECT)).toBeUndefined();
    expect(ownViewport({ value: '100pct-100pct' }, PROJECT)).toBeUndefined();
    expect(ownViewport({ value: 'phone' }, PROJECT, { disabled: true })).toBeUndefined();
  });
});

describe('order of precedence', () => {
  const story = { key: 'phone', label: 'Phone', width: 375, height: 667 };

  it('per-story override, then the story’s own viewport, then the collection, then the view default', () => {
    expect(resolveStoryViewport({ item: { width: 500 }, story, collection: { name: 'wide' }, options })).toEqual({
      source: 'item',
      label: '500px',
      width: 500,
      global: '500-100pct',
    });
    expect(resolveStoryViewport({ story, collection: { name: 'wide' }, options })).toEqual({
      source: 'story',
      key: 'phone',
      label: 'Phone',
      width: 375,
      height: 667,
    });
    expect(resolveStoryViewport({ collection: { name: 'wide' }, options })).toEqual({
      source: 'collection',
      key: 'wide',
      label: 'Wide',
      width: 1440,
      global: 'wide',
    });
    expect(resolveStoryViewport({ options })).toEqual({ source: 'view' });
  });

  it("needs no URL global for the story's own viewport: its preview applies it already", () => {
    expect(resolveStoryViewport({ story, options }).global).toBeUndefined();
  });

  it('skips a choice that names a viewport no longer in the list', () => {
    expect(resolveStoryViewport({ item: { name: 'gone' }, collection: { name: 'phone' }, options })).toMatchObject({
      source: 'collection',
      key: 'phone',
    });
    expect(choiceViewport({ name: 'gone' }, options)).toBeUndefined();
  });

  it('builds the globals URL parameter', () => {
    expect(viewportGlobalsParam('mobile1')).toBe('viewport.value:mobile1');
    expect(viewportGlobalsParam('390-100pct')).toBe('viewport.value:390-100pct');
  });
});

describe('viewport input from the agent tools', () => {
  const range = { min: 40, max: 4000 };

  it('takes a key, a display name or a width', () => {
    expect(parseViewportInput('phone', options, range)).toEqual({ name: 'phone' });
    expect(parseViewportInput('wide', options, range)).toEqual({ name: 'wide' });
    expect(parseViewportInput('PHONE', options, range)).toEqual({ name: 'phone' });
    expect(parseViewportInput(390, options, range)).toEqual({ width: 390 });
    expect(parseViewportInput('390px', options, range)).toEqual({ width: 390 });
  });

  it('rejects unknown names, naming the valid ones, and widths out of range', () => {
    expect(() => parseViewportInput('mobile1', options, range)).toThrow(
      'unknown viewport "mobile1"; valid viewports: "phone" (Phone, 375 × 667), "wide" (Wide, 1440 wide), or a width in pixels',
    );
    expect(() => parseViewportInput(20, options, range)).toThrow('from 40 to 4000');
    expect(() => parseViewportInput(390.5, options, range)).toThrow('whole number');
  });
});
