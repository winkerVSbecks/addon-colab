import { describe, expect, it } from 'vitest';

import { frameGlobalsParam, selectedItem, toolbarGlobalLabel, toolbarGlobals } from './globals';

const globalTypes = {
  theme: {
    name: 'Theme',
    description: 'Global theme for components',
    toolbar: {
      icon: 'paintbrush',
      title: 'Theme',
      items: [
        { value: 'light', title: 'Light', icon: 'sun' },
        { value: 'dark', title: 'Dark', icon: 'moon' },
      ],
      dynamicTitle: true,
    },
  },
  locale: {
    description: 'Internationalization locale',
    toolbar: {
      icon: 'globe',
      items: ['en', { value: 'fr', title: 'Français', right: 'FR' }, { type: 'reset', title: 'Reset locale' }],
      dynamicTitle: false,
    },
  },
  // No toolbar: not offered.
  secret: { name: 'Secret' },
  // Per frame: never the page's.
  viewport: { toolbar: { items: ['mobile1'] } },
  // Only a reset item: nothing to choose.
  empty: { toolbar: { items: [{ type: 'reset', title: 'Reset' }] } },
};

describe('toolbarGlobals', () => {
  it('offers the globals that have a toolbar, normalised as Storybook does', () => {
    const globals = toolbarGlobals(globalTypes);
    expect(globals.map((global) => global.id)).toEqual(['theme', 'locale']);
    expect(globals[1]).toEqual({
      id: 'locale',
      description: 'Internationalization locale',
      icon: 'globe',
      items: [
        { value: 'en', title: 'en' },
        { value: 'fr', title: 'Français', right: 'FR' },
        { title: 'Reset locale', type: 'reset' },
      ],
      dynamicTitle: false,
      preventDynamicIcon: false,
    });
  });

  it('is empty without global types', () => {
    expect(toolbarGlobals(undefined)).toEqual([]);
    expect(toolbarGlobals({})).toEqual([]);
  });
});

describe('toolbarGlobalLabel', () => {
  const [theme, locale] = toolbarGlobals(globalTypes);

  it("shows the selected item's title and icon", () => {
    expect(toolbarGlobalLabel(theme!, 'dark')).toEqual({
      icon: 'moon',
      title: 'Dark',
      name: 'Global theme for components',
    });
    expect(toolbarGlobalLabel(theme!, undefined)).toEqual({
      icon: 'paintbrush',
      title: 'Theme',
      name: 'Global theme for components',
    });
  });

  it('keeps the title when the title is not dynamic', () => {
    expect(toolbarGlobalLabel(locale!, 'fr').title).toBeUndefined();
    expect(selectedItem(locale!, 'fr')?.title).toBe('Français');
  });
});

describe('frameGlobalsParam', () => {
  const initial = { theme: 'light', locale: 'en', viewport: { value: undefined }, background: { value: 'light' } };

  it('is empty while the globals are the initial ones', () => {
    expect(frameGlobalsParam(undefined)).toBe('');
    expect(frameGlobalsParam({ values: initial, initial })).toBe('');
  });

  it('carries the globals that differ, without the viewport', () => {
    expect(
      frameGlobalsParam({
        values: { ...initial, theme: 'dark', locale: 'fr', viewport: { value: 'mobile1' } },
        initial,
      }),
    ).toBe('theme:dark;locale:fr');
  });

  it("uses Storybook's URL form for objects and special values", () => {
    expect(
      frameGlobalsParam({
        values: { ...initial, background: { value: 'dark', grid: true }, label: 'two words' },
        initial,
      }),
    ).toBe('background.value:dark;background.grid:!true;label:two words');
  });
});
