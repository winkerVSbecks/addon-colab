import { STORY_MISSING, STORY_RENDERED, STORY_RENDER_PHASE_CHANGED } from 'storybook/internal/core-events';
import type { FrameStatus } from './frame-status';
import { MAX_STORY_HEIGHT, MIN_STORY_HEIGHT } from '../../collection-file';
import { stableMeasurement } from './frame-size';

/** Only the nested preview knows when its story has rendered. Load and resize can both precede it. */
export function watchComposedPreview(
  frame: HTMLIFrameElement,
  {
    storyId,
    refId,
    timeoutMs,
    onStatus,
    onHeight,
  }: {
    storyId: string;
    refId: string;
    timeoutMs: number;
    onStatus: (status: FrameStatus) => void;
    onHeight: (height: number) => void;
  },
) {
  const origin = new URL(frame.src).origin;
  const timeout = setTimeout(() => {
    onStatus({ kind: 'error', message: 'The story took too long to load', detail: '', timedOut: true });
  }, timeoutMs);
  function report(status: FrameStatus) {
    clearTimeout(timeout);
    onStatus(status);
  }
  let latest: number | null = null;
  let applied: number | undefined;
  let appliedAt = 0;
  let previousViewport: number | undefined;
  let growth = 0;
  const measurement = stableMeasurement(
    () => latest,
    (height) => {
      applied = height;
      appliedAt = performance.now();
      onHeight(height);
    },
  );
  function receive(event: MessageEvent) {
    if (event.origin !== origin || !event.source || event.source !== frame.contentWindow) return;
    let data = event.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (data?.key === 'storybook-channel') {
      if (data.refId != null && data.refId !== refId) return;
      const event = data.event;
      if (!Array.isArray(event?.args)) return;
      const [arg] = event.args;
      if (event.type === STORY_RENDERED && arg === storyId) report({ kind: 'ready' });
      if (event.type === STORY_MISSING && arg === storyId) report({ kind: 'missing' });
      if (event.type === STORY_RENDER_PHASE_CHANGED && arg?.storyId === storyId && arg.newPhase === 'errored') {
        report({ kind: 'error', message: 'Composed story failed to render', detail: refId + ' / ' + storyId });
      }
      return;
    }
    if (data?.context !== 'iframe.resize' || !Number.isFinite(data.height) || data.height <= 0) return;
    // Storybook reports a viewport resize on an animation frame. Allow a few
    // frames for layout and delivery, then treat later growth as independent.
    const viewport = frame.clientHeight;
    const echo = viewport === applied && viewport !== previousViewport && performance.now() - appliedAt < 150;
    previousViewport = viewport;
    const next = Math.min(MAX_STORY_HEIGHT, Math.max(MIN_STORY_HEIGHT, Math.ceil(data.height)));
    // A 100vh story plus padding can grow on every resize. Only count
    // consecutive growth: Storybook may send just one report per toggle.
    growth = echo && next > viewport ? growth + 1 : 0;
    if (growth >= 4) return;
    latest = next;
    measurement.sample();
  }
  const request = () => frame.contentWindow?.postMessage(JSON.stringify({ context: 'iframe.resize.request' }), origin);
  window.addEventListener('message', receive);
  frame.addEventListener('load', request);
  request();
  return () => {
    clearTimeout(timeout);
    measurement.dispose();
    window.removeEventListener('message', receive);
    frame.removeEventListener('load', request);
  };
}
