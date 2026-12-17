// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  elementAtStoryPoint,
  storyDocument,
  storyFacts,
  storyClipRect,
  storyRendered,
  wheelScroller,
} from './story-dom';
import { isTyping } from './use-threads';

afterEach(() => {
  delete (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__;
  document.body.innerHTML = '';
  document.body.removeAttribute('inert');
  document.body.className = '';
});

describe('elementAtStoryPoint', () => {
  it('lifts inert for the hit test (a frozen story) and puts it back as it was', () => {
    document.body.setAttribute('inert', 'true');
    const button = document.createElement('button');
    document.body.append(button);
    const seen: (string | null)[] = [];
    document.elementFromPoint = vi.fn(() => {
      seen.push(document.body.getAttribute('inert'));
      return button;
    });
    expect(elementAtStoryPoint(document, { x: 10, y: 10 })).toBe(button);
    expect(seen).toEqual([null]);
    expect(document.body.getAttribute('inert')).toBe('true');
  });

  it('leaves a body that is not inert alone, also when the hit test throws', () => {
    document.elementFromPoint = vi.fn(() => {
      throw new Error('boom');
    });
    expect(() => elementAtStoryPoint(document, { x: 0, y: 0 })).toThrow('boom');
    expect(document.body.hasAttribute('inert')).toBe(false);
    document.body.setAttribute('inert', '');
    expect(() => elementAtStoryPoint(document, { x: 0, y: 0 })).toThrow('boom');
    expect(document.body.getAttribute('inert')).toBe('');
  });

  it('looks through Storybook’s highlights to the element under them', () => {
    document.body.innerHTML =
      '<div id="storybook-root"><button></button></div><div id="storybook-highlights-root"><div><i></i></div></div>';
    const [button, highlight, inside] = ['button', '#storybook-highlights-root > div', 'i'].map(
      (selector) => document.querySelector(selector)!,
    );
    document.elementFromPoint = vi.fn(() => inside!);
    document.elementsFromPoint = vi.fn(() => [inside!, highlight!, button!, document.body]);
    expect(elementAtStoryPoint(document, { x: 10, y: 10 })).toBe(button);
  });
});

describe('storyRendered', () => {
  it('needs Storybook to show the story and the root to have content', () => {
    document.body.innerHTML = '<div id="storybook-root"></div>';
    expect(storyRendered(document)).toBe(false);
    document.body.classList.add('sb-show-main');
    expect(storyRendered(document)).toBe(false);
    document.getElementById('storybook-root')!.innerHTML = '<button>Hi</button>';
    expect(storyRendered(document)).toBe(true);
  });
});

describe('storyDocument', () => {
  it('is null without an iframe or a readable document', () => {
    expect(storyDocument(null)).toBeNull();
    const iframe = {
      get contentDocument() {
        throw new Error('cross-origin');
      },
    } as unknown as HTMLIFrameElement;
    expect(storyDocument(iframe)).toBeNull();
  });
});

describe('storyFacts', () => {
  it('reads title and story file from the preview’s index', () => {
    (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__ = {
      storyStoreValue: {
        storyIndex: {
          entries: {
            'example-button--primary': { title: 'Example/Button', importPath: './src/stories/Button.stories.ts' },
          },
        },
      },
    };
    expect(storyFacts('example-button--primary')).toEqual({
      storyId: 'example-button--primary',
      title: 'Example/Button',
      importPath: './src/stories/Button.stories.ts',
    });
    expect(storyFacts('missing--story')).toBeNull();
  });

  it('is null without a preview', () => {
    expect(storyFacts('example-button--primary')).toBeNull();
  });
});

describe('isTyping', () => {
  const key = (target: EventTarget, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'c', bubbles: true, ...init });
    Object.defineProperty(event, 'target', { value: target });
    return event;
  };

  it('is true in fields and with modifiers, false elsewhere', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const plain = document.createElement('div');
    document.body.append(input, textarea, editable, plain);
    expect(isTyping(key(input))).toBe(true);
    expect(isTyping(key(textarea))).toBe(true);
    expect(isTyping(key(editable))).toBe(true);
    expect(isTyping(key(plain))).toBe(false);
    expect(isTyping(key(plain, { metaKey: true }))).toBe(true);
    expect(isTyping(key(plain, { ctrlKey: true }))).toBe(true);
  });
});

describe('wheelScroller', () => {
  /** happy-dom lays nothing out: give an element the scroll metrics a browser would. */
  function metrics(element: Element, { scrollHeight, clientHeight, scrollTop = 0 }: Record<string, number>) {
    Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight });
    Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight });
    element.scrollTop = scrollTop;
    Object.defineProperty(element, 'scrollTop', { configurable: true, writable: true, value: scrollTop });
  }

  function story() {
    document.body.innerHTML = `<div id="storybook-root"><h2>Inbox</h2><div id="list" style="overflow-y: auto; height: 160px"><div id="inner"><button id="row">Reply</button></div></div></div>`;
    const list = document.getElementById('list')!;
    const scroller = document.scrollingElement!;
    metrics(list, { scrollHeight: 800, clientHeight: 160 });
    metrics(scroller, { scrollHeight: 2000, clientHeight: 600 });
    return { list, scroller, row: document.getElementById('row')!, heading: document.querySelector('h2')! };
  }

  it('picks the nearest box under the pointer that can scroll that way', () => {
    const { list, row } = story();
    expect(wheelScroller(document, row, 0, 40)).toBe(list);
  });

  it('then the story document, once the box is at its end or does not scroll that way', () => {
    const { list, scroller, row, heading } = story();
    expect(wheelScroller(document, row, 0, -40)).toBeNull();
    metrics(list, { scrollHeight: 800, clientHeight: 160, scrollTop: 640 });
    expect(wheelScroller(document, row, 0, 40)).toBe(scroller);
    expect(wheelScroller(document, heading, 0, 40)).toBe(scroller);
  });

  it('else nothing: the page scrolls', () => {
    const { scroller, row } = story();
    metrics(scroller, { scrollHeight: 600, clientHeight: 600 });
    metrics(document.getElementById('list')!, { scrollHeight: 800, clientHeight: 160, scrollTop: 640 });
    expect(wheelScroller(document, row, 0, 40)).toBeNull();
    expect(wheelScroller(document, null, 0, 40)).toBeNull();
  });
});

describe('storyClipRect', () => {
  const rect = (element: Element, left: number, top: number, width: number, height: number) => {
    element.getBoundingClientRect = () =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: width });
    Object.defineProperty(element, 'clientHeight', { configurable: true, value: height });
  };

  it('is the inside of the boxes that clip the element, nearest and outer overlapped', () => {
    document.body.innerHTML = `<div id="storybook-root"><div id="outer" style="overflow-x: hidden; overflow-y: hidden"><ul id="list" style="overflow-x: auto; overflow-y: auto"><li><button id="b">Reply</button></li></ul></div></div>`;
    rect(document.getElementById('outer')!, 0, 0, 400, 180);
    rect(document.getElementById('list')!, 10, 50, 300, 160);
    expect(storyClipRect(document.getElementById('b')!)).toEqual({ left: 10, top: 50, width: 300, height: 130 });
  });

  it('leaves out boxes that do not clip the element: around its containing block, or inline', () => {
    const clipOf = (box: string, position: string) => {
      document.body.innerHTML = `<div id="storybook-root"><div id="box" style="overflow-x: hidden; overflow-y: hidden; ${box}"><div><button id="b" style="position: ${position}">Reply</button></div></div></div>`;
      rect(document.getElementById('box')!, 0, 0, 100, 40);
      return storyClipRect(document.getElementById('b')!);
    };
    const inside = { left: 0, top: 0, width: 100, height: 40 };
    expect(clipOf('', 'static')).toEqual(inside);
    expect(clipOf('', 'absolute')).toBeNull();
    expect(clipOf('position: relative', 'absolute')).toEqual(inside);
    expect(clipOf('position: relative', 'fixed')).toBeNull();
    expect(clipOf('transform: translateX(1px)', 'fixed')).toEqual(inside);
    expect(clipOf('display: inline', 'static')).toBeNull();
  });

  describe('and an element placed by its containing block', () => {
    const inside = { left: 0, top: 0, width: 100, height: 40 };
    /** The clip of a `position`ed button in a wrapper with `wrapper`, in a scroll box with `box`. */
    const clipOf = (position: string, box: string, wrapper = '') => {
      document.body.innerHTML = `<div id="storybook-root"><div id="box" style="overflow-x: auto; overflow-y: auto; ${box}"><div style="${wrapper}"><button id="b" style="position: ${position}">Reply</button></div></div></div>`;
      rect(document.getElementById('box')!, 0, 0, 100, 40);
      return storyClipRect(document.getElementById('b')!);
    };

    it.each([
      'transform: translateX(1px)',
      'translate: 1px',
      'scale: 1',
      'rotate: 0deg',
      'offset-path: path("M0 0 H1")',
      'transform-style: preserve-3d',
      'perspective: 100px',
      'filter: blur(1px)',
      'backdrop-filter: blur(1px)',
      'contain: layout',
      'contain: size paint',
      'contain: strict',
      'contain: content',
      'content-visibility: auto',
      'will-change: transform',
      'will-change: opacity, translate',
      'will-change: perspective',
      'will-change: -webkit-filter',
      'will-change: backdrop-filter',
      'will-change: contain',
    ])('a box with %s holds fixed and absolute elements', (box) => {
      const css = box.replaceAll('"', "'");
      expect(clipOf('fixed', css)).toEqual(inside);
      expect(clipOf('absolute', css)).toEqual(inside);
    });

    it.each([
      'transform: none',
      'translate: none',
      'transform-style: flat',
      'contain: size',
      'contain: inline-size',
      'container-type: size',
      'content-visibility: visible',
      'will-change: auto',
      'will-change: opacity',
      'will-change: transform-origin',
    ])('a box with %s holds neither', (box) => {
      expect(clipOf('fixed', box)).toBeNull();
      expect(clipOf('absolute', box)).toBeNull();
    });

    it('will-change: position holds absolute elements only', () => {
      expect(clipOf('absolute', 'will-change: position')).toEqual(inside);
      expect(clipOf('fixed', 'will-change: position')).toBeNull();
    });

    it('display: contents has no box to hold them with', () => {
      expect(clipOf('absolute', '', 'display: contents; position: relative')).toBeNull();
      expect(clipOf('fixed', '', 'display: contents; transform: scale(1)')).toBeNull();
    });

    it('an inline box holds them with a position or a filter, not with a transform', () => {
      expect(clipOf('absolute', '', 'display: inline; position: relative')).toEqual(inside);
      expect(clipOf('fixed', '', 'display: inline; filter: blur(1px)')).toEqual(inside);
      expect(clipOf('fixed', '', 'display: inline; will-change: filter')).toEqual(inside);
      expect(clipOf('absolute', '', 'display: inline; transform: scale(1)')).toBeNull();
      expect(clipOf('fixed', '', 'display: inline; will-change: transform')).toBeNull();
      expect(clipOf('fixed', '', 'display: inline; contain: layout')).toBeNull();
    });
  });

  describe('and a shape in an svg', () => {
    const HIDES = 'overflow-x: hidden; overflow-y: hidden';
    const clipOf = (html: string, inner = {}) => {
      document.body.innerHTML = `<div id="storybook-root">${html}</div>`;
      for (const [side, value] of Object.entries(inner))
        Object.defineProperty(document.getElementById('inner')!, side, { value: { baseVal: { value } } });
      const outer = document.querySelector('svg')!;
      rect(outer, 10, 20, 100, 40);
      // happy-dom gives an svg neither of these.
      Object.defineProperties(outer, { clientLeft: { value: 0 }, clientTop: { value: 0 } });
      outer.getScreenCTM = () => ({ a: 2, b: 0, c: 0, d: 2, e: 10, f: 20 }) as DOMMatrix;
      return storyClipRect(document.getElementById('shape')!);
    };
    const inside = { left: 10, top: 20, width: 100, height: 40 };

    it('is the svg, inline or not, whatever position the shape has', () => {
      expect(clipOf(`<svg style="display: inline; ${HIDES}"><rect id="shape" /></svg>`)).toEqual(inside);
      expect(clipOf(`<svg style="display: block; ${HIDES}"><rect id="shape" /></svg>`)).toEqual(inside);
      expect(
        clipOf(`<svg style="display: inline; ${HIDES}"><rect id="shape" style="position: fixed" /></svg>`),
      ).toEqual(inside);
      expect(clipOf('<svg style="display: inline"><rect id="shape" /></svg>')).toBeNull();
    });

    it('is not a group, which does not clip', () => {
      expect(clipOf(`<svg style="display: inline"><g style="${HIDES}"><rect id="shape" /></g></svg>`)).toBeNull();
    });

    it('is an svg in the svg, at its place there', () => {
      const html = `<svg style="display: inline"><svg id="inner" style="${HIDES}"><rect id="shape" /></svg></svg>`;
      const at = { x: 5, y: 5, width: 30, height: 10 };
      expect(clipOf(html, at)).toEqual({ left: 20, top: 30, width: 60, height: 20 });
    });
  });

  it('is cut on one axis only by a box that clips on one axis', () => {
    const clipOf = (overflow: string) => {
      document.body.innerHTML = `<div id="storybook-root"><div id="outer" style="overflow-x: auto; overflow-y: auto"><div id="box" style="${overflow}"><button id="b">Reply</button></div></div></div>`;
      rect(document.getElementById('outer')!, 0, 0, 400, 300);
      rect(document.getElementById('box')!, 10, 20, 100, 40);
      return storyClipRect(document.getElementById('b')!);
    };
    expect(clipOf('overflow-x: clip; overflow-y: visible')).toEqual({ left: 10, top: 0, width: 100, height: 300 });
    expect(clipOf('overflow-x: visible; overflow-y: clip')).toEqual({ left: 0, top: 20, width: 400, height: 40 });
    expect(clipOf('overflow-x: clip; overflow-y: clip')).toEqual({ left: 10, top: 20, width: 100, height: 40 });
  });

  it('is null when nothing inside the story clips the element', () => {
    document.body.innerHTML = `<div id="storybook-root"><p><button id="b">Reply</button></p></div>`;
    expect(storyClipRect(document.getElementById('b')!)).toBeNull();
  });
});
