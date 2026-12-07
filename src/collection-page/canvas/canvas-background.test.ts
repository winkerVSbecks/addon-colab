// @vitest-environment happy-dom
// The canvas background setting: parsing what is stored (field by field, falling back to the
// default), colours per fill, and the hook (persists to localStorage, follows other tabs).
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CANVAS_BACKGROUND_STORAGE_KEY,
  type CanvasBackground,
  DEFAULT_CANVAS_BACKGROUND,
  canvasColors,
  canvasScheme,
  parseCanvasBackground,
  readCanvasBackground,
  resetCanvasBackgroundCache,
  useCanvasBackground,
  writeCanvasBackground,
} from './canvas-background';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  localStorage.clear();
  resetCanvasBackgroundCache();
});

describe('parseCanvasBackground', () => {
  it('is the default (dots on, theme colour) when nothing or garbage is stored', () => {
    expect(DEFAULT_CANVAS_BACKGROUND).toEqual({ dots: true, fill: 'theme' });
    for (const raw of [null, undefined, '', '{', 'null', '3', '"dark"'])
      expect(parseCanvasBackground(raw)).toEqual(DEFAULT_CANVAS_BACKGROUND);
  });

  it('keeps each field it understands and falls back for the rest', () => {
    expect(parseCanvasBackground('{"dots":false,"fill":"black"}')).toEqual({ dots: false, fill: 'black' });
    expect(parseCanvasBackground('{"dots":false,"fill":"purple"}')).toEqual({ dots: false, fill: 'theme' });
    expect(parseCanvasBackground('{"dots":"no","fill":"white"}')).toEqual({ dots: true, fill: 'white' });
  });
});

describe('canvasColors', () => {
  const theme = { color: '#abcdef', dot: '#123456' };
  it('follows the theme for theme, and is fixed otherwise', () => {
    expect(canvasColors('theme', theme)).toEqual(theme);
    expect(canvasColors('white', theme).color).toBe('#ffffff');
    expect(canvasColors('black', theme).color).toBe('#000000');
    expect(canvasColors('black', theme).dot).toMatch(/255, 255, 255/);
  });
});

describe('canvasScheme', () => {
  it('keeps the page theme for theme, and picks the scheme that reads on each fixed colour', () => {
    expect(canvasScheme('theme')).toBeUndefined();
    expect([canvasScheme('white'), canvasScheme('light')]).toEqual(['light', 'light']);
    expect([canvasScheme('dark'), canvasScheme('black')]).toEqual(['dark', 'dark']);
  });
});

describe('storage', () => {
  it('round-trips through localStorage', () => {
    writeCanvasBackground({ dots: false, fill: 'dark' });
    expect(localStorage.getItem(CANVAS_BACKGROUND_STORAGE_KEY)).toBe('{"dots":false,"fill":"dark"}');
    expect(readCanvasBackground()).toEqual({ dots: false, fill: 'dark' });
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    expect(readCanvasBackground(broken)).toEqual(DEFAULT_CANVAS_BACKGROUND);
    expect(() => writeCanvasBackground({ dots: false, fill: 'dark' }, broken)).not.toThrow();
  });
});

describe('useCanvasBackground', () => {
  let host: HTMLElement;
  let root: Root;
  let current: [CanvasBackground, (change: Partial<CanvasBackground>) => void];
  function Probe() {
    current = useCanvasBackground();
    return null;
  }
  beforeEach(() => {
    host = document.createElement('div');
    root = createRoot(host);
  });
  afterEach(() => act(() => root.unmount()));

  it('starts from what is stored, and stores each change', () => {
    writeCanvasBackground({ dots: false, fill: 'light' });
    act(() => root.render(createElement(Probe)));
    expect(current[0]).toEqual({ dots: false, fill: 'light' });
    act(() => current[1]({ dots: true }));
    expect(current[0]).toEqual({ dots: true, fill: 'light' });
    expect(readCanvasBackground()).toEqual({ dots: true, fill: 'light' });
  });

  it('updates every user on the page at once', () => {
    const seen: CanvasBackground[] = [];
    function Other() {
      seen.push(useCanvasBackground()[0]);
      return null;
    }
    act(() => root.render(createElement('div', null, createElement(Probe), createElement(Other))));
    act(() => current[1]({ fill: 'white' }));
    expect(seen.at(-1)).toEqual({ dots: true, fill: 'white' });
  });

  it('follows a change made in another tab', () => {
    act(() => root.render(createElement(Probe)));
    expect(current[0]).toEqual(DEFAULT_CANVAS_BACKGROUND);
    localStorage.setItem(CANVAS_BACKGROUND_STORAGE_KEY, '{"dots":false,"fill":"black"}');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: CANVAS_BACKGROUND_STORAGE_KEY }));
    });
    expect(current[0]).toEqual({ dots: false, fill: 'black' });
  });
});
