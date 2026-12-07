/**
 * Stops JavaScript animations in paused story frames, including the ones Storybook's own freezer
 * misses.
 *
 * A paused frame loads its story with `freeze=finished`. Once the story has rendered, Storybook's
 * freezer pauses CSS and Web Animations, cancels the timers and animation frames it saw being
 * requested, and refuses new ones. It sees them by replacing `window.requestAnimationFrame`,
 * `setTimeout` and `setInterval` while the preview starts, after the project's preview config and
 * everything it imports have loaded. Code that took a reference to one of them before then (an
 * animation library imported from `.storybook/preview`: GSAP's ticker, framer-motion's frame loop)
 * calls the browser's own function directly, so its loop keeps running and the tab stays busy.
 *
 * `pausedTimers` runs first instead, from a `<script>` the preset adds to the preview's `<head>`
 * (`previewHead`), before any module. In a frame loaded with `freeze=finished` it wraps those
 * functions, and `requestIdleCallback`, so that a callback due after the story is frozen is dropped
 * (an interval is cleared), whoever holds the reference. It also pauses `<video>`, `<audio>` and
 * SVG (SMIL) animations when the story freezes. Frozen means Storybook has added its freeze style
 * (`#storybook-freeze-after-finished`). Before that, everything runs as usual, so the story renders
 * and its play function and loaders run as they would.
 *
 * Not covered: work in Web Workers (an `OffscreenCanvas` animated in a worker) and loops that never
 * wait on a timer or a frame (one driven by `MessageChannel` or promises alone). Those are rare for
 * animation, and nothing in the page can stop them short of unloading the frame.
 *
 * Self-contained, because it runs as the text of a `<script>`: no imports and nothing from module
 * scope.
 */
export function pausedTimers(win: Window & typeof globalThis): void {
  const doc = win.document;
  const params = new URLSearchParams(win.location.search);
  const viewMode = params.get('viewMode') ?? 'story';
  if (params.get('freeze') !== 'finished' || viewMode !== 'story') return;

  const FREEZE_STYLE_ID = 'storybook-freeze-after-finished';
  const frozen = () => !!doc.getElementById(FREEZE_STYLE_ID);
  type Scheduler = (callback: (...args: unknown[]) => unknown, ...rest: unknown[]) => number;
  const target = win as unknown as Record<string, unknown>;

  /** Replaces `name` with a version whose callbacks are dropped once frozen. */
  const gate = (name: string, onDropped?: (id: number) => void) => {
    const original = target[name];
    if (typeof original !== 'function') return;
    const replacement = function (this: unknown, callback: unknown, ...rest: unknown[]) {
      // A string handler (`setTimeout('code')`) is passed through as it is.
      if (typeof callback !== 'function') return (original as Scheduler).call(win, callback as never, ...rest);
      let id = 0;
      const gated = function (this: unknown, ...args: unknown[]) {
        if (frozen()) {
          onDropped?.(id);
          return undefined;
        }
        return (callback as (...args: unknown[]) => unknown).apply(this, args);
      };
      id = (original as Scheduler).call(win, gated, ...rest);
      return id;
    };
    target[name] = replacement;
  };

  const clearInterval = win.clearInterval.bind(win);
  gate('requestAnimationFrame');
  gate('requestIdleCallback');
  gate('setTimeout');
  gate('setInterval', (id) => clearInterval(id));

  // When the story freezes: pause media and SVG animations, which no timer drives.
  const pauseMedia = () => {
    doc.querySelectorAll('video, audio').forEach((media) => {
      try {
        (media as HTMLMediaElement).pause();
      } catch {
        // a media element that cannot pause has nothing to stop
      }
    });
    doc.querySelectorAll('svg').forEach((svg) => {
      try {
        (svg as SVGSVGElement).pauseAnimations?.();
      } catch {
        // as above
      }
    });
  };
  const observer = new win.MutationObserver(() => {
    if (!frozen()) return;
    observer.disconnect();
    pauseMedia();
  });
  observer.observe(doc.documentElement, { childList: true, subtree: true });
}

/** The `<script>` that runs `pausedTimers` in the preview, for the preset's `previewHead`. */
export const PAUSED_TIMERS_SCRIPT = `<script data-colab-paused-timers>(${String(pausedTimers)})(window);</script>`;
