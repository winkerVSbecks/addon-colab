import { setMaxListeners } from 'node:events';
import { expect, it } from 'vitest';
import { sharePreviewSockets } from './dev-sockets';

// Node 22.12 does not expose the browser's CloseEvent.
class CloseEvent extends Event {
  readonly code: number;
  readonly reason: string;
  readonly wasClean: boolean;

  constructor(type: string, init: CloseEventInit = {}) {
    super(type, init);
    this.code = init.code ?? 0;
    this.reason = init.reason ?? '';
    this.wasClean = init.wasClean ?? false;
  }
}

class Socket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent: string[] = [];
  open() {
    this.readyState = Socket.OPEN;
    this.dispatchEvent(new Event('open'));
  }
  send(message: string) {
    this.sent.push(message);
  }
  close() {
    this.readyState = Socket.CLOSED;
    this.dispatchEvent(new CloseEvent('close', { code: 1001 }));
  }
}

function setup() {
  const sockets: Socket[] = [];
  const href = 'http://localhost:6006/iframe.html?id=example&viewMode=story';
  class NativeSocket extends Socket {
    constructor() {
      super();
      setMaxListeners(0, this);
      sockets.push(this);
    }
  }
  const parent = { location: new URL(href), WebSocket: NativeSocket };
  const preview = (owned = true) => {
    const w = Object.assign(new EventTarget(), {
      location: new URL(href),
      parent,
      frameElement: owned ? { src: href, matches: () => true } : null,
      CHANNEL_OPTIONS: { wsToken: 'storybook' },
      WebSocket: NativeSocket,
      EventTarget,
      Event,
      MessageEvent,
      CloseEvent,
      DOMException,
      AbortController,
      queueMicrotask,
    });
    const win = w as unknown as Window & typeof globalThis;
    sharePreviewSockets(win);
    return win;
  };
  return { preview, sockets };
}

const vite = 'ws://localhost:6006/?token=vite';
const storybook = 'ws://localhost:6006/storybook-server-channel?token=storybook&page=preview';

it('delivers updates to late previews and releases only the departing preview', async () => {
  const { preview, sockets } = setup();
  const firstWindow = preview();
  const first = new firstWindow.WebSocket(vite, 'vite-hmr');
  const native = sockets[0]!;
  native.open();
  const middle = Array.from({ length: 50 }, () => {
    const w = preview();
    new w.WebSocket(vite, 'vite-hmr');
    return w;
  });

  const last = new (preview().WebSocket)(vite, 'vite-hmr');
  expect(last.readyState).toBe(last.CONNECTING);
  const updates: string[] = [];
  last.addEventListener('message', ({ data }) => updates.push(data));
  await new Promise<void>((resolve) => last.addEventListener('open', () => resolve(), { once: true }));
  expect(sockets).toHaveLength(1);

  firstWindow.dispatchEvent(new Event('pagehide'));
  expect(first.readyState).toBe(first.CLOSED);
  expect(last.readyState).toBe(last.OPEN);
  native.dispatchEvent(new MessageEvent('message', { data: 'story update' }));
  expect(updates).toEqual(['story update']);

  for (const w of middle) w.dispatchEvent(new Event('pagehide'));
  last.close();
  expect(native.readyState).toBe(Socket.CLOSED);
  new (preview().WebSocket)(vite, 'vite-hmr');
  expect(sockets).toHaveLength(2);
});

it('keeps the two development protocols separate and preserves native sockets outside the board', () => {
  const { preview, sockets } = setup();
  const first = preview();
  const channel = new first.WebSocket(storybook);
  const messages: string[] = [];
  channel.onopen = () => channel.send('request comments');
  channel.onmessage = ({ data }) => messages.push(data);
  new (preview().WebSocket)(storybook);
  new first.WebSocket(vite, 'vite-hmr');
  new first.WebSocket('ws://localhost:6006/chat');
  new first.WebSocket('ws://other.invalid:6006/?token=vite', 'vite-hmr');
  new (preview(false).WebSocket)(storybook);
  expect(sockets).toHaveLength(5);

  const native = sockets[0]!;
  native.open();
  expect(native.sent).toEqual(['request comments']);
  native.dispatchEvent(new MessageEvent('message', { data: 'comments received' }));
  expect(messages).toEqual(['comments received']);
  const closes: number[] = [];
  channel.onclose = ({ code }) => closes.push(code);
  native.close();
  expect(closes).toEqual([1001]);
  new (preview().WebSocket)(storybook);
  expect(sockets).toHaveLength(6);
});

it('shares Vite recovery probes after a failed HMR connection', () => {
  const { preview, sockets } = setup();
  const previews = [preview(), preview()];
  const events: Array<string | number> = [];
  for (const w of previews) {
    const client = new w.WebSocket(vite, 'vite-hmr');
    client.addEventListener('error', () => events.push('error'));
    client.addEventListener('close', ({ code }) => events.push(code));
  }

  const native = sockets[0]!;
  native.dispatchEvent(new Event('error'));
  native.readyState = Socket.CLOSED;
  native.dispatchEvent(new CloseEvent('close', { code: 1006 }));
  expect(events).toEqual(['error', 'error', 1006, 1006]);

  for (const w of previews) {
    const probe = new w.WebSocket('ws://localhost:6006/', 'vite-ping');
    probe.addEventListener('open', () => {
      events.push('connected');
      probe.close();
    });
  }
  expect(sockets).toHaveLength(2);
  const probe = sockets[1]!;
  probe.open();
  expect(events.slice(-2)).toEqual(['connected', 'connected']);
  expect(probe.readyState).toBe(Socket.CLOSED);
});
