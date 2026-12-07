// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PAUSED_TIMERS_SCRIPT, pausedTimers } from './paused-timers';

type Callback = (...args: unknown[]) => void;

/** A window whose schedulers queue callbacks for the test to run, like a browser's own functions. */
function fakeWindow(search: string) {
  const queued = new Map<number, Callback>();
  let next = 1;
  const schedule = vi.fn((callback: Callback) => {
    const id = next++;
    queued.set(id, callback);
    return id;
  });
  const clearInterval = vi.fn((id: number) => queued.delete(id));
  const win = {
    document,
    location: { search },
    MutationObserver,
    requestAnimationFrame: schedule,
    requestIdleCallback: schedule,
    setTimeout: schedule,
    setInterval: schedule,
    clearInterval,
  };
  /** Runs and forgets every queued callback, as a browser does with animation frames. */
  let time = 0;
  const flush = () => {
    const due = [...queued];
    queued.clear();
    time += 16;
    for (const [, callback] of due) callback(time);
  };
  return { win, schedule, clearInterval, flush, queued };
}

const freeze = () => {
  const style = document.createElement('style');
  style.id = 'storybook-freeze-after-finished';
  document.head.appendChild(style);
};

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});
afterEach(() => vi.restoreAllMocks());

describe('pausedTimers', () => {
  it('leaves a frame without freeze=finished alone', () => {
    const { win, schedule } = fakeWindow('?id=a--b&viewMode=story');
    pausedTimers(win as never);
    expect(win.requestAnimationFrame).toBe(schedule);
    expect(win.setTimeout).toBe(schedule);
  });

  it('leaves docs pages alone', () => {
    const { win, schedule } = fakeWindow('?id=a--docs&viewMode=docs&freeze=finished');
    pausedTimers(win as never);
    expect(win.requestAnimationFrame).toBe(schedule);
  });

  it('runs callbacks while the story renders, and drops them once it is frozen', () => {
    const { win, flush } = fakeWindow('?id=a--b&viewMode=story&embed=true&freeze=finished');
    // A reference taken before Storybook's freezer runs, as an animation library keeps it.
    const early = { raf: 0 as unknown as typeof window.requestAnimationFrame };
    pausedTimers(win as never);
    early.raf = win.requestAnimationFrame as never;

    const frames: number[] = [];
    const step = (time: number) => {
      frames.push(time);
      early.raf(step);
    };
    early.raf(step);
    flush();
    flush();
    expect(frames).toHaveLength(2);

    freeze();
    flush();
    flush();
    expect(frames).toHaveLength(2);
  });

  it('clears an interval that comes due after the story is frozen', () => {
    const { win, queued, clearInterval } = fakeWindow('?id=a--b&freeze=finished');
    pausedTimers(win as never);
    const tick = vi.fn();
    const id = (win.setInterval as unknown as (callback: Callback, ms: number) => number)(tick, 16);
    queued.get(id)!();
    expect(tick).toHaveBeenCalledTimes(1);

    freeze();
    queued.get(id)!();
    expect(tick).toHaveBeenCalledTimes(1);
    expect(clearInterval).toHaveBeenCalledWith(id);
  });

  it('passes string handlers and extra arguments through', () => {
    const { win, schedule } = fakeWindow('?freeze=finished');
    pausedTimers(win as never);
    (win.setTimeout as unknown as (handler: string, ms: number) => number)('void 0', 5);
    expect(schedule).toHaveBeenLastCalledWith('void 0', 5);
    const handler = vi.fn();
    (win.setTimeout as unknown as (handler: Callback, ms: number, arg: string) => number)(handler, 5, 'x');
    expect(schedule).toHaveBeenLastCalledWith(expect.any(Function), 5, 'x');
  });

  it('pauses media and SVG animations when the story freezes', async () => {
    const { win } = fakeWindow('?freeze=finished');
    const video = document.createElement('video');
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
    document.body.appendChild(video);
    pausedTimers(win as never);
    expect(pause).not.toHaveBeenCalled();
    freeze();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pause).toHaveBeenCalled();
  });

  it('is a script the preview can run as it is', () => {
    expect(PAUSED_TIMERS_SCRIPT).toMatch(/^<script data-colab-paused-timers>\(function pausedTimers\(win\)/);
    const body = PAUSED_TIMERS_SCRIPT.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const { win, schedule } = fakeWindow('?freeze=finished');
    new Function('window', body)(win);
    expect(win.requestAnimationFrame).not.toBe(schedule);
  });
});
