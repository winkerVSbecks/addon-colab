// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PIN_RADIUS, markStyles, storyEdges } from './mark-style';

/** Where the pin is drawn, relative to the box's top-right corner: right and down are positive. */
function pin(atEdge: { top: boolean; right: boolean }, dark: boolean) {
  const { styles } = markStyles({ number: 7, more: false, dark, focused: false, atEdge });
  const svg = decodeURIComponent(styles.borderImageSource!);
  const read = (pattern: RegExp) => Number(pattern.exec(svg)![1]);
  const [top = 0, right = 0] = styles.borderImageOutset!.split(' ').map(parseFloat);
  const [topSlice = 0, rightSlice = 0] = styles.borderImageSlice!.split(' ').map(Number);
  const size = read(/svg" width="(\d+)"/);
  const [x, y] = [read(/cx="([\d.]+)"/), read(/cy="([\d.]+)"/)];
  // Past its slice, the pin would stretch with the element.
  expect(x - PIN_RADIUS).toBeGreaterThanOrEqual(size - rightSlice);
  expect(y + PIN_RADIUS).toBeLessThanOrEqual(topSlice);
  return { x: x - size + right, y: y - top };
}

describe('the pin of a mark', () => {
  it.each([false, true])('is on the corner, and inside it at the edges of the story (dark: %s)', (dark) => {
    expect(pin({ top: false, right: false }, dark)).toEqual({ x: 0, y: 0 });
    expect(pin({ top: true, right: false }, dark)).toEqual({ x: 0, y: PIN_RADIUS });
    expect(pin({ top: false, right: true }, dark)).toEqual({ x: -PIN_RADIUS, y: 0 });
    expect(pin({ top: true, right: true }, dark)).toEqual({ x: -PIN_RADIUS, y: PIN_RADIUS });
  });
});

describe('storyEdges', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('is about the story, not about what is scrolled into view', () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(document.documentElement, 'scrollWidth', 'get').mockReturnValue(900);
    const element = document.body.appendChild(document.createElement('p'));
    const edges = (top: number, right: number, fixed = false) => {
      element.getBoundingClientRect = () => ({ top, right }) as DOMRect;
      return storyEdges(element, fixed);
    };
    expect(edges(0, 400)).toEqual({ top: true, right: true });
    expect(edges(PIN_RADIUS, 400 - PIN_RADIUS)).toEqual({ top: false, right: false });
    expect(edges(50, 600)).toEqual({ top: false, right: false });
    expect(edges(50, 900)).toEqual({ top: false, right: true });
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200);
    expect(edges(0, 100)).toEqual({ top: false, right: false });
    expect(edges(0, 100, true)).toEqual({ top: true, right: false });
  });
});
