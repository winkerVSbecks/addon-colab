// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OPEN_ATTRIBUTE, openPausedFrame } from './paused-frame';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A paused story frame on the page: an iframe whose document Storybook will freeze. */
function pausedFrame() {
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.body.innerHTML = '<div id="storybook-root"><button>Save</button></div>';
  doc.body.setAttribute('inert', '');
  const freeze = () => {
    const style = doc.createElement('style');
    style.id = 'storybook-freeze-after-finished';
    doc.head.appendChild(style);
  };
  return { iframe, doc, freeze };
}

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => vi.restoreAllMocks());

describe('openPausedFrame', () => {
  it('waits until the story is frozen, then opens it to hit testing', async () => {
    const { iframe, doc, freeze } = pausedFrame();
    openPausedFrame(iframe, doc);
    expect(doc.body.hasAttribute('inert')).toBe(true);
    expect(iframe.hasAttribute(OPEN_ATTRIBUTE)).toBe(false);

    freeze();
    await settle();
    expect(doc.body.hasAttribute('inert')).toBe(false);
    expect(iframe.hasAttribute(OPEN_ATTRIBUTE)).toBe(true);
    expect(doc.getElementById('colab-paused-frame')?.textContent).toContain('cursor: default');

    // Storybook puts `inert` back (it follows the manager's): taken off again.
    doc.body.setAttribute('inert', '');
    await settle();
    expect(doc.body.hasAttribute('inert')).toBe(false);
  });

  it('opens at once when the story is already frozen', () => {
    const { iframe, doc, freeze } = pausedFrame();
    freeze();
    openPausedFrame(iframe, doc);
    expect(iframe.hasAttribute(OPEN_ATTRIBUTE)).toBe(true);
  });

  it('keeps hover and moves from the story, but not from its window', () => {
    const { iframe, doc, freeze } = pausedFrame();
    freeze();
    openPausedFrame(iframe, doc);
    const win = doc.defaultView!;
    const story = vi.fn();
    const tool = vi.fn();
    const root = doc.getElementById('storybook-root')!;
    for (const name of ['mouseover', 'pointermove', 'focusin']) {
      root.addEventListener(name, story);
      win.addEventListener(name, tool, true);
      doc.querySelector('button')!.dispatchEvent(new win.Event(name, { bubbles: true }));
    }
    expect(story).not.toHaveBeenCalled();
    expect(tool).toHaveBeenCalledTimes(3);
  });

  it('sends the wheel on to the iframe', () => {
    // happy-dom's WheelEvent has no pointer position or modifier keys: those (the point on the page,
    // Ctrl for zoom) are covered in the browser (scripts/check-collection-paused.mjs).
    const { iframe, doc, freeze } = pausedFrame();
    freeze();
    openPausedFrame(iframe, doc);
    const seen: WheelEvent[] = [];
    iframe.addEventListener('wheel', (event) => {
      seen.push(event as WheelEvent);
      event.preventDefault();
    });
    const win = doc.defaultView!;
    const wheel = new win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 4, deltaY: 30 });
    doc.querySelector('button')!.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(seen.map((event) => [event.deltaX, event.deltaY])).toEqual([[4, 30]]);
  });

  it('leaves a wheel the page already took alone (a zoom wheel forwarded by forwardZoomWheel)', () => {
    const { iframe, doc, freeze } = pausedFrame();
    freeze();
    openPausedFrame(iframe, doc);
    const seen = vi.fn();
    iframe.addEventListener('wheel', seen);
    const win = doc.defaultView!;
    // Already prevented, as `forwardZoomWheel` leaves a zoom wheel the page used.
    const wheel = new win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 30 });
    wheel.preventDefault();
    doc.querySelector('button')!.dispatchEvent(wheel);
    expect(seen).not.toHaveBeenCalled();
  });

  it('scrolls the page when nothing on it takes the wheel', () => {
    const { iframe, doc, freeze } = pausedFrame();
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    freeze();
    openPausedFrame(iframe, doc);
    const win = doc.defaultView!;
    doc.body.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 }));
    expect(scrollBy).toHaveBeenCalledWith(0, 40);
  });

  it('undoes its listeners', () => {
    const { iframe, doc, freeze } = pausedFrame();
    freeze();
    const close = openPausedFrame(iframe, doc);
    close();
    const story = vi.fn();
    doc.getElementById('storybook-root')!.addEventListener('mouseover', story);
    doc.querySelector('button')!.dispatchEvent(new doc.defaultView!.Event('mouseover', { bubbles: true }));
    expect(story).toHaveBeenCalled();
  });
});
