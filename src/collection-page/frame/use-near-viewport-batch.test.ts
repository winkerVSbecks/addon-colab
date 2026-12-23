// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useNearViewport } from './use-near-viewport';

type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;
let observers: Callback[] = [];

beforeEach(() => {
  observers = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: Callback) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const entry = (isIntersecting: boolean) => {
  const size = isIntersecting ? 10 : 0;
  return {
    isIntersecting,
    intersectionRect: { width: size, height: size } as DOMRectReadOnly,
    rootBounds: { width: 1000, height: 800 } as DOMRectReadOnly,
  };
};

it('follows the newest entry when a busy page delivers entering and leaving together', () => {
  let state: ReturnType<typeof useNearViewport> | undefined;
  function Frame() {
    const ref = React.useRef<HTMLDivElement>(null);
    state = useNearViewport(ref);
    return React.createElement('div', { ref });
  }
  const canvas = document.createElement('div');
  canvas.setAttribute('data-story-frame-root', '');
  document.body.append(canvas);
  const root = createRoot(canvas);
  act(() => root.render(React.createElement(Frame)));
  expect(observers).toHaveLength(4);
  const deliver = (...entries: ReturnType<typeof entry>[]) =>
    act(() => observers.forEach((callback) => callback(entries)));

  deliver(entry(true));
  expect(state).toEqual({ near: true, visible: true, ahead: true, returnable: true });
  deliver(entry(true), entry(false));
  expect(state).toEqual({ near: false, visible: false, ahead: false, returnable: false });
  deliver(entry(false), entry(true));
  expect(state).toEqual({ near: true, visible: true, ahead: true, returnable: true });

  act(() => root.unmount());
  canvas.remove();
});
