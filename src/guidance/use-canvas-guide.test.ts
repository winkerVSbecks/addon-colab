// @vitest-environment happy-dom
import { act, createElement, StrictMode, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createCollectionFile } from '../collection-file';
import { canvasRevision } from './canvas-layout';
import { type CanvasDetail, useCanvasGuide } from './use-canvas-guide';

it('owns one listener through effect replay and refuses pending reflow or temporary measurements', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('frameElement', { id: 'storybook-preview-iframe' });
  const meta = document.createElement('meta');
  meta.name = 'colab-guidance';
  document.head.append(meta);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const collection = createCollectionFile({ id: 'c', name: 'C' });
  const revision = await canvasRevision(collection);
  const guide = vi.fn();
  const selection: string[] = [];
  const page = {
    collection,
    unstable: true,
    temporary: false,
    editing: false,
    measured: () => true,
    automatic: new Map([
      ['a', {}],
      ['b', {}],
    ]),
    boxes: [] as { id: string; x: number; y: number; width: number; height: number }[],
    threads: { threads: [], pinsVisible: false, openId: null },
    list: { shown: false, show: vi.fn() },
    selection,
    camera: {
      camera: () => ({ pending: false, area: { width: 500, height: 400 }, view: { x: 0, y: 0, zoom: 1 } }),
      guide,
    },
  };
  const read = vi.fn(() => page as unknown as ReturnType<Parameters<typeof useCanvasGuide>[1]>);
  function Probe() {
    const ref = useRef<HTMLDivElement>(null);
    useCanvasGuide(ref, read);
    return createElement('div', { ref, 'data-colab-canvas': '' });
  }
  const listeners = vi.spyOn(document, 'addEventListener');
  try {
    act(() => root.render(createElement(StrictMode, {}, createElement(Probe))));
    const signals = listeners.mock.calls
      .filter(([name]) => name === 'colab-frame-press')
      .map(([, , options]) => (options as AddEventListenerOptions).signal!);
    expect(signals.filter((signal) => !signal.aborted).length).toBe(window.parent.document === document ? 2 : 1);
    const detail: CanvasDetail = {
      request: { command: { action: 'pan', direction: 'left' }, revision },
      started: Date.now(),
      check: vi.fn(),
      linked: () => true,
    };
    const run = () => {
      el.firstElementChild!.dispatchEvent(new CustomEvent('colab-guide-canvas', { bubbles: true, detail }));
      return detail.result;
    };
    await expect(run()).rejects.toThrow('layout changed');
    expect(detail.check).toHaveBeenCalledTimes(1);
    page.unstable = false;
    page.temporary = true;
    detail.request.command = { action: 'plan-layout', revision, itemIds: 'a', view: 'grid', placement: 'here' };
    await expect(run()).rejects.toThrow('unmeasured');
    page.temporary = false;
    selection.push(...Array.from({ length: 9 }, (_, i) => String(i)));
    detail.request.command = { action: 'state' };
    await expect(run()).resolves.toMatchObject({ selection: [], selectionCount: 9, primary: '8' });
    el.firstElementChild!.innerHTML = '<div data-story-frame-live></div>';
    detail.request.command = { action: 'zoom', step: 'in' };
    await expect(run()).rejects.toThrow('unsafe view');
    expect(guide).not.toHaveBeenCalled();
    for (const [i, id] of ['a', 'b'].entries()) {
      collection.items.push({ id, storyId: 'example--story' });
      page.boxes.push({ id, x: 0, y: 200 * i, width: 100, height: 100 });
    }
    el.firstElementChild!.innerHTML =
      '<div data-colab-item="a"><div data-story-frame-status="idle"></div></div><div data-colab-item="b"><div data-colab-paint="ready"></div></div>';
    const camera = page.camera;
    let view = { x: 0, y: 0, zoom: 1 };
    camera.camera = () => ({ pending: false, area: { width: 500, height: 400 }, view });
    guide.mockImplementation((next) => {
      view = next;
    });
    detail.request = { command: { action: 'fit', itemId: 'b' }, revision: await canvasRevision(collection) };
    await expect(run()).rejects.toThrow('unmeasured');
    detail.started = Date.now();
    const pending = run();
    const child = document.createElement('iframe');
    el.firstElementChild!.append(child);
    child.dispatchEvent(new Event('load'));
    child.contentDocument!.dispatchEvent(new WheelEvent('wheel'));
    await expect(pending).rejects.toThrow('interrupted');
    act(() => root.unmount());
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  } finally {
    if (el.firstChild) act(() => root.unmount());
    listeners.mockRestore();
    meta.remove();
    el.remove();
    vi.unstubAllGlobals();
  }
});
