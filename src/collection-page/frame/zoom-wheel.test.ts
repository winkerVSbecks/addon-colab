import { describe, expect, it, vi } from 'vitest';

import { forwardZoomWheel, framePointInPage, isZoomWheel } from './zoom-wheel';

const box = (left: number, top: number, width: number, height: number) => ({
  getBoundingClientRect: () => ({ left, top, width, height }),
  clientLeft: 0,
  clientTop: 0,
  clientWidth: width,
  clientHeight: height,
});

describe('framePointInPage', () => {
  it('offsets a point by where the iframe is', () => {
    expect(framePointInPage(box(100, 50, 400, 300), 10, 20)).toEqual({ x: 110, y: 70 });
  });

  it('scales a point by the zoom the iframe is drawn at', () => {
    // Laid out 400 × 300, drawn at 50% (a zoomed-out canvas).
    const frame = { ...box(100, 50, 200, 150), clientWidth: 400, clientHeight: 300 };
    expect(framePointInPage(frame, 40, 60)).toEqual({ x: 120, y: 80 });
  });

  it('counts the border', () => {
    const frame = { ...box(0, 0, 404, 304), clientLeft: 2, clientTop: 2, clientWidth: 400, clientHeight: 300 };
    expect(framePointInPage(frame, 10, 10)).toEqual({ x: 12, y: 12 });
  });

  it('does not divide by zero for an iframe with no size', () => {
    expect(framePointInPage(box(5, 6, 0, 0), 1, 2)).toEqual({ x: 6, y: 8 });
  });
});

describe('isZoomWheel', () => {
  it('is Ctrl (a pinch) or Cmd', () => {
    expect(isZoomWheel({ ctrlKey: true, metaKey: false })).toBe(true);
    expect(isZoomWheel({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(isZoomWheel({ ctrlKey: false, metaKey: false })).toBe(false);
  });
});

/** An iframe whose page handles (prevents) forwarded wheels when `handled`. */
function fakeFrame(handled: boolean) {
  let listener: ((event: WheelEvent) => void) | undefined;
  const view = {
    document: {},
    addEventListener: vi.fn((_type: string, fn: (event: WheelEvent) => void) => (listener = fn)),
    removeEventListener: vi.fn(),
  };
  class FakeWheelEvent {
    constructor(
      public type: string,
      public init: WheelEventInit,
    ) {}
  }
  const dispatched: FakeWheelEvent[] = [];
  const iframe = {
    ...box(100, 50, 400, 300),
    contentWindow: view,
    ownerDocument: { defaultView: { WheelEvent: FakeWheelEvent } },
    dispatchEvent: vi.fn((event: FakeWheelEvent) => {
      dispatched.push(event);
      return !handled;
    }),
  } as unknown as HTMLIFrameElement;
  const wheel = (init: Partial<WheelEvent>) => {
    const event = {
      clientX: 10,
      clientY: 20,
      deltaX: 0,
      deltaY: -50,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      defaultPrevented: false,
      preventDefault: vi.fn(),
      ...init,
    } as unknown as WheelEvent;
    listener?.(event);
    return event;
  };
  return { iframe, view, dispatched, wheel };
}

describe('forwardZoomWheel', () => {
  it('hands a Cmd+wheel to the page at the same point, and prevents it when the page used it', () => {
    const { iframe, dispatched, wheel } = fakeFrame(true);
    forwardZoomWheel(iframe);
    const event = wheel({ metaKey: true });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: 'wheel',
      init: { clientX: 110, clientY: 70, deltaY: -50, metaKey: true, bubbles: true, cancelable: true },
    });
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("leaves the browser's own zoom alone when nothing in the page used it", () => {
    const { iframe, dispatched, wheel } = fakeFrame(false);
    forwardZoomWheel(iframe);
    const event = wheel({ ctrlKey: true });
    expect(dispatched).toHaveLength(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('keeps a plain wheel in the story', () => {
    const { iframe, dispatched, wheel } = fakeFrame(true);
    forwardZoomWheel(iframe);
    const event = wheel({});
    expect(dispatched).toHaveLength(0);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('stops listening on cleanup', () => {
    const { iframe, view } = fakeFrame(true);
    forwardZoomWheel(iframe)();
    expect(view.removeEventListener).toHaveBeenCalledWith('wheel', expect.any(Function), { capture: true });
  });

  it('does nothing for a cross-origin story', () => {
    const iframe = {
      get contentWindow() {
        return {
          get document() {
            throw new Error('cross-origin');
          },
        };
      },
    } as unknown as HTMLIFrameElement;
    expect(() => forwardZoomWheel(iframe)()).not.toThrow();
  });
});
