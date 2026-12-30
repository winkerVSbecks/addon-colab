import { afterEach, expect, it, vi } from 'vitest';
import { watchComposedPreview } from './composed-preview';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  const parent = new EventTarget();
  vi.stubGlobal('window', parent);
  const origin = 'https://remote.example';
  const contentWindow = { postMessage: vi.fn() };
  const frame = Object.assign(new EventTarget(), {
    clientHeight: 120,
    src: origin + '/iframe.html?id=example--one',
    contentWindow,
  });
  const commit = vi.fn();
  const onStatus = vi.fn();
  const stop = watchComposedPreview(frame as unknown as HTMLIFrameElement, {
    storyId: 'example--one',
    refId: 'ocean',
    timeoutMs: 20000,
    onStatus,
    onHeight: commit,
  });
  const send = (data: unknown, overrides: object = {}) =>
    parent.dispatchEvent(Object.assign(new Event('message'), { origin, source: contentWindow, data, ...overrides }));
  return { send, commit, stop, frame, onStatus };
}

it('only accepts dimensions from the expected origin and iframe', () => {
  const { send, commit, frame, stop } = setup();
  expect(frame.contentWindow.postMessage).toHaveBeenCalledWith(
    JSON.stringify({ context: 'iframe.resize.request' }),
    'https://remote.example',
  );
  const data = { context: 'iframe.resize', height: 201 };
  send(data, { origin: 'https://other.example' });
  send(data, { source: {} });
  send('not json');
  send({ ...data, context: 'unrelated' });
  for (const height of [0, -1, NaN, Infinity, '123']) send({ ...data, height });
  vi.advanceTimersByTime(300);
  expect(commit).not.toHaveBeenCalled();
  send(JSON.stringify(data));
  send({ ...data, height: 120.5 });
  vi.advanceTimersByTime(150);
  expect(commit).toHaveBeenCalledExactlyOnceWith(121);
  send(data);
  stop();
  send(data);
  frame.dispatchEvent(new Event('load'));
  vi.advanceTimersByTime(500);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(frame.contentWindow.postMessage).toHaveBeenCalledTimes(1);
});

it('bounds viewport feedback and accepts new content after it settles', () => {
  const { send, commit, stop, frame } = setup();
  commit.mockImplementation((height) => {
    frame.clientHeight = height;
  });
  for (let i = 0; i < 5; i++) {
    send({ context: 'iframe.resize', height: 160 + i * 32 });
    vi.advanceTimersByTime(180);
  }
  expect(commit).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(800);
  send({ context: 'iframe.resize', height: 80 });
  vi.advanceTimersByTime(150);
  expect(commit).toHaveBeenLastCalledWith(80);
  stop();
});

it('keeps accepting independent increases after the viewport has settled', () => {
  const { send, commit, stop, frame } = setup();
  const heights = [149, 181, 213, 245, 277];
  for (const height of heights) {
    send({ context: 'iframe.resize', height });
    vi.advanceTimersByTime(180);
    frame.clientHeight = height;
    vi.advanceTimersByTime(500);
  }
  expect(commit.mock.calls.flat()).toEqual(heights);
  stop();
});

it('accepts alternating heights with only one report per change', () => {
  const { send, commit, stop, frame } = setup();
  const heights = [149, 269, 149, 269, 149];
  for (const height of heights) {
    send({ context: 'iframe.resize', height });
    vi.advanceTimersByTime(180);
    frame.clientHeight = height;
  }
  expect(commit.mock.calls.flat()).toEqual(heights);
  stop();
});

it('follows rapid interaction even when the final height repeats a previous one', () => {
  const { send, commit, stop, frame } = setup();
  for (const height of [269, 149, 269, 149, 269]) {
    send({ context: 'iframe.resize', height });
    vi.advanceTimersByTime(150);
    frame.clientHeight = height;
    send({ context: 'iframe.resize', height });
    vi.advanceTimersByTime(150);
  }
  expect(commit.mock.calls.flat()).toEqual([269, 149, 269, 149, 269]);
  stop();
});

function channel(type: string, arg: unknown) {
  return { key: 'storybook-channel', refId: 'ocean', event: { type, args: [arg] } };
}

it('waits for the requested story in this preview, even after load and resize', () => {
  const { frame, send, onStatus, stop } = setup();
  const rendered = channel('storyRendered', 'example--one');
  frame.dispatchEvent(new Event('load'));
  send({ context: 'iframe.resize', height: 65 });
  send(rendered, { source: {} });
  send(rendered, { origin: 'https://other.example' });
  send({ ...rendered, refId: 'forest' });
  send({ ...rendered, key: 'other' });
  send(channel('storyRendered', 'example--two'));
  send(channel('storyRenderPhaseChanged', { storyId: 'example--two', newPhase: 'errored' }));
  send({ key: 'storybook-channel', event: { type: 'storyRendered', args: null } });
  expect(onStatus).not.toHaveBeenCalled();
  send(JSON.stringify(rendered));
  vi.advanceTimersByTime(21000);
  expect(onStatus).toHaveBeenCalledExactlyOnceWith({ kind: 'ready' });
  stop();
  send(rendered);
  expect(onStatus).toHaveBeenCalledTimes(1);
});

it('reports a stalled render and recovers when the preview eventually renders', () => {
  const { send, onStatus, stop } = setup();
  vi.advanceTimersByTime(20000);
  expect(onStatus).toHaveBeenCalledWith(expect.objectContaining({ kind: 'error', timedOut: true }));
  send(channel('storyRendered', 'example--one'));
  expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready' });
  stop();
});

it('reports missing stories and render errors without waiting for the timeout', () => {
  const { send, onStatus, stop } = setup();
  send(channel('storyMissing', 'example--one'));
  expect(onStatus).toHaveBeenLastCalledWith({ kind: 'missing' });
  send(channel('storyRenderPhaseChanged', { storyId: 'example--one', newPhase: 'errored' }));
  expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'error' }));
  vi.advanceTimersByTime(21000);
  expect(onStatus).toHaveBeenCalledTimes(2);
  stop();
});

it('cancels the render timeout when the frame leaves the collection', () => {
  const { onStatus, stop } = setup();
  stop();
  vi.advanceTimersByTime(21000);
  expect(onStatus).not.toHaveBeenCalled();
});
