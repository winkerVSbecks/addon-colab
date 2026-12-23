// This runs in previewHead before Vite or Storybook constructs its socket.
// Each child still runs its own HMR runtime and Storybook channel. Sharing the
// wire connections keeps a large board within the browser's per-site budget.
// Keep this function self-contained so the preset can inline it.
export function sharePreviewSockets(w: Window & typeof globalThis) {
  const frame = w.frameElement as HTMLIFrameElement | null;
  if (
    !frame?.matches('[data-colab-canvas] [data-colab-item] iframe[data-story-frame-iframe]') ||
    frame.src !== w.location.href ||
    w.location.pathname !== new URL('iframe.html', w.parent.location.href).pathname
  )
    return;

  const NativeSocket = w.WebSocket;
  type Connection = { socket: WebSocket; clients: number };
  const host = w.parent as Window & typeof globalThis & { __COLAB_DEV_SOCKETS__?: Map<string, Connection> };
  const pool = (host.__COLAB_DEV_SOCKETS__ ??= new Map<string, Connection>());
  const origin = w.location.origin.replace(/^http/, 'ws');
  const hmrEndpoints = new Set<string>();

  function subscribe(url: string, protocol?: string) {
    const key = JSON.stringify([url, protocol]);
    let shared = pool.get(key);
    if (!shared || shared.socket.readyState >= NativeSocket.CLOSING) {
      const socket = new host.WebSocket(url, protocol);
      shared = { socket, clients: 0 };
      pool.set(key, shared);
      socket.addEventListener('close', () => {
        if (pool.get(key)?.socket === socket) pool.delete(key);
      });
    }
    const connection = shared;
    const socket = connection.socket;
    connection.clients++;
    const events = new w.AbortController();

    // Both clients use the text WebSocket API. Give each a separate event
    // target so one child's teardown or event handlers never affect another.
    const client = Object.assign(new w.EventTarget(), {
      CONNECTING: NativeSocket.CONNECTING,
      OPEN: NativeSocket.OPEN,
      CLOSING: NativeSocket.CLOSING,
      CLOSED: NativeSocket.CLOSED,
      url,
      onopen: null as WebSocket['onopen'],
      onmessage: null as WebSocket['onmessage'],
      onerror: null as WebSocket['onerror'],
      onclose: null as WebSocket['onclose'],
      send(data: string) {
        if (!opened && !events.signal.aborted) throw new w.DOMException('Socket is connecting', 'InvalidStateError');
        if (!events.signal.aborted) socket.send(data);
      },
      close() {
        if (events.signal.aborted) return;
        release();
        w.queueMicrotask(() => emit('close', new w.CloseEvent('close', { wasClean: true, code: 1000 })));
      },
    });
    let opened = false;
    Object.defineProperty(client, 'readyState', {
      get: () => (events.signal.aborted ? NativeSocket.CLOSED : opened ? socket.readyState : NativeSocket.CONNECTING),
    });

    function emit<T extends 'open' | 'message' | 'error' | 'close'>(type: T, event: WebSocketEventMap[T]) {
      client.dispatchEvent(event);
      const handler = client[`on${type}`] as ((this: EventTarget, event: WebSocketEventMap[T]) => void) | null;
      handler?.call(client, event);
    }
    function release() {
      events.abort();
      if (--connection.clients !== 0 || pool.get(key) !== connection) return;
      pool.delete(key);
      socket.close();
    }
    function open() {
      if (events.signal.aborted || opened) return;
      opened = true;
      emit('open', new w.Event('open'));
    }

    const options = { signal: events.signal };
    // Late subscribers still need time to attach their open handlers.
    if (socket.readyState === NativeSocket.OPEN) w.queueMicrotask(open);
    else socket.addEventListener('open', open, options);
    socket.addEventListener(
      'message',
      ({ data, origin }) => emit('message', new w.MessageEvent('message', { data, origin })),
      options,
    );
    socket.addEventListener('error', () => emit('error', new w.Event('error')), options);
    socket.addEventListener(
      'close',
      ({ code, reason, wasClean }) => {
        release();
        emit('close', new w.CloseEvent('close', { code, reason, wasClean }));
      },
      options,
    );
    w.addEventListener('pagehide', release, options);
    return client;
  }

  w.WebSocket = new Proxy(NativeSocket, {
    construct(target, args, newTarget) {
      const [input, protocol] = args;
      if (newTarget === w.WebSocket && typeof input === 'string' && /^wss?:\/\//.test(input)) {
        const url = new URL(input);
        const config = w as typeof w & { CHANNEL_OPTIONS?: { wsPath?: string; wsToken?: string } };
        const channel = config.CHANNEL_OPTIONS;
        if (url.origin === origin && !url.username && !url.password && !url.hash) {
          const endpoint = url.origin + url.pathname;
          if (protocol === 'vite-hmr' && url.searchParams.has('token')) {
            hmrEndpoints.add(endpoint);
            return subscribe(url.href, protocol);
          }
          // A shared HMR disconnect wakes many Vite clients at once.
          if (protocol === 'vite-ping' && !url.search && hmrEndpoints.has(endpoint))
            return subscribe(url.href, protocol);
          if (
            protocol === undefined &&
            url.pathname === (channel?.wsPath ?? '/storybook-server-channel') &&
            url.searchParams.get('page') === 'preview' &&
            url.searchParams.get('token') === channel?.wsToken
          )
            return subscribe(url.href);
        }
      }
      return Reflect.construct(target, args, newTarget);
    },
  });
}

export const SHARE_PREVIEW_SOCKETS = `<script data-colab-dev-sockets>(${String(sharePreviewSockets)})(window);</script>`;
