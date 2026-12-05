import { buildArgsParam } from 'storybook/internal/router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { clearStoryModesCache, loadStoryModes } from './collection-page/collection/use-story-modes';
import { storyFrameUrl } from './collection-page/frame/frame-url';
import { encodeGlobals, modeViewport, storyModes } from './modes';
import { DEFAULT_VIEWPORT_OPTIONS, viewportOptions } from './viewports';

describe('storyModes', () => {
  it('is empty when the story has no modes', () => {
    expect(storyModes(undefined)).toEqual([]);
    expect(storyModes({})).toEqual([]);
    expect(storyModes({ chromatic: {} })).toEqual([]);
    expect(storyModes({ chromatic: { modes: {} } })).toEqual([]);
    expect(storyModes({ chromatic: { modes: 'dark' } })).toEqual([]);
  });

  it('lists several modes in declared order', () => {
    expect(
      storyModes({
        chromatic: {
          modes: {
            'light mobile': { theme: 'light', viewport: 'mobile1' },
            dark: { theme: 'dark', locale: 'fr' },
            wide: { viewport: 1200 },
          },
        },
      }),
    ).toEqual([
      { name: 'light mobile', globals: { theme: 'light' }, viewport: { name: 'mobile1' } },
      { name: 'dark', globals: { theme: 'dark', locale: 'fr' } },
      { name: 'wide', globals: {}, viewport: { width: 1200 } },
    ]);
  });

  it('drops disabled modes, including ones a story turns off after inheriting them', () => {
    // As Storybook merges the project's `{ dark: { theme: 'dark' } }` with the story's `{ dark: { disable: true } }`.
    const modes = storyModes({
      chromatic: {
        modes: { dark: { theme: 'dark', disable: true }, light: { theme: 'light', disable: false } },
      },
    });
    expect(modes).toEqual([{ name: 'light', globals: { theme: 'light' } }]);
  });

  it("maps a viewport key against the story's own viewport list", () => {
    const parameters = {
      viewport: { options: { phone: { name: 'Phone', styles: { width: '375px', height: '667px' } } } },
      chromatic: { modes: { a: { viewport: 'phone' }, b: { viewport: 'mobile1' }, c: { viewport: 'Phone' } } },
    };
    expect(storyModes(parameters)).toEqual([
      { name: 'a', globals: {}, viewport: { name: 'phone' } },
      { name: 'b', globals: {}, skippedGlobals: ['viewport'] },
      { name: 'c', globals: {}, viewport: { name: 'phone' } },
    ]);
  });

  it('reports globals that cannot go in the URL', () => {
    expect(
      storyModes({
        chromatic: { modes: { odd: { theme: 'dark', render: () => null, list: ['a'], label: 'a/b', viewport: 9 } } },
      }),
    ).toEqual([
      {
        name: 'odd',
        globals: { theme: 'dark', render: expect.any(Function), list: ['a'], label: 'a/b' },
        skippedGlobals: ['viewport', 'render', 'list', 'label'],
      },
    ]);
  });
});

describe('modeViewport', () => {
  const options = DEFAULT_VIEWPORT_OPTIONS;

  it('takes a viewport key or name', () => {
    expect(modeViewport('tablet', options)).toEqual({ name: 'tablet' });
    expect(modeViewport('Small mobile', options)).toEqual({ name: 'mobile1' });
    expect(modeViewport('nope', options)).toBeUndefined();
  });

  it('takes a width in pixels', () => {
    expect(modeViewport(1200, options)).toEqual({ width: 1200 });
    expect(modeViewport('390px', options)).toEqual({ width: 390 });
    expect(modeViewport('390', options)).toEqual({ width: 390 });
    expect(modeViewport('390-100pct', options)).toEqual({ width: 390 });
    expect(modeViewport(10, options)).toBeUndefined();
    expect(modeViewport(99999, options)).toBeUndefined();
  });

  it("takes Storybook's viewport global object and a { width } object", () => {
    expect(modeViewport({ value: 'mobile2', isRotated: false }, options)).toEqual({ name: 'mobile2' });
    expect(modeViewport({ width: 800, height: 600 }, options)).toEqual({ width: 800 });
    expect(modeViewport({}, viewportOptions(undefined))).toBeUndefined();
  });
});

describe('encodeGlobals', () => {
  /** Storybook's own encoding, as its preview reads it back from the URL (`+` is a space). */
  const storybook = (globals: Record<string, unknown>) => buildArgsParam({}, globals).replace(/\+/g, ' ');

  it("matches Storybook's own format", () => {
    const globals = {
      theme: 'dark',
      locale: 'fr',
      scale: 1.5,
      reducedMotion: true,
      empty: null,
      background: '#ff0000',
      tint: 'rgba(0, 0, 0, 0.5)',
      label: 'two words',
      viewport: { value: 'mobile1', isRotated: false },
    };
    const { param, skipped } = encodeGlobals(globals);
    expect(skipped).toEqual([]);
    expect(param).toBe(storybook(globals));
    expect(param).toBe(
      'theme:dark;locale:fr;scale:1.5;reducedMotion:!true;empty:!null;background:!hex(ff0000);tint:!rgba(0,0,0,0.5);label:two words;viewport.value:mobile1;viewport.isRotated:!false',
    );
  });

  it('skips values Storybook refuses in a URL, as it does', () => {
    const globals = { ok: 'yes', fn: () => 1, url: 'https://x', nested: { bad: 'a.b' }, 'bad.key': 'x', list: [1] };
    expect(encodeGlobals(globals)).toEqual({ param: 'ok:yes', skipped: ['fn', 'url', 'nested', 'bad.key', 'list'] });
    expect(storybook({ ok: 'yes', fn: () => 1, url: 'https://x', nested: { bad: 'a.b' }, 'bad.key': 'x' })).toBe(
      'ok:yes',
    );
  });
});

describe('storyFrameUrl with globals', () => {
  it('writes the globals and the viewport into one parameter', () => {
    const url = storyFrameUrl('a--b', { live: true, viewport: 'mobile1', globals: { theme: 'dark', locale: 'fr' } });
    expect(url).toBe(
      'iframe.html?id=a--b&viewMode=story&globals=theme%3Adark%3Blocale%3Afr%3Bviewport.value%3Amobile1',
    );
    expect(new URLSearchParams(url.split('?')[1]).get('globals')).toBe(
      buildArgsParam({}, { theme: 'dark', locale: 'fr', viewport: { value: 'mobile1' } }),
    );
  });

  it("lets the viewport option win over a mode's viewport global, and leaves out what cannot be encoded", () => {
    const url = storyFrameUrl('a--b', {
      live: true,
      viewport: '390-100pct',
      globals: { viewport: 'tablet', fn: () => 1, label: 'two words' },
    });
    expect(url).toBe('iframe.html?id=a--b&viewMode=story&globals=label%3Atwo+words%3Bviewport.value%3A390-100pct');
  });

  it('writes no globals parameter when there are none', () => {
    expect(storyFrameUrl('a--b', { live: true, globals: {} })).toBe('iframe.html?id=a--b&viewMode=story');
  });
});

describe('loadStoryModes', () => {
  afterEach(() => {
    clearStoryModesCache();
    delete (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__;
  });

  it("reads modes from the preview's prepared story, once per story", async () => {
    const loadStory = vi.fn(async () => ({ parameters: { chromatic: { modes: { dark: { theme: 'dark' } } } } }));
    (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__ = { loadStory };
    expect(await loadStoryModes('a--b')).toEqual([{ name: 'dark', globals: { theme: 'dark' } }]);
    await loadStoryModes('a--b');
    expect(loadStory).toHaveBeenCalledTimes(1);
  });

  it('is empty when the story cannot be loaded or there is no preview', async () => {
    expect(await loadStoryModes('x--y')).toEqual([]);
    clearStoryModesCache();
    (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__ = {
      loadStory: () => Promise.reject(new Error('missing')),
    };
    expect(await loadStoryModes('x--y')).toEqual([]);
  });
});
