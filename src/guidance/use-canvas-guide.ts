import { useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { CHROME_HIDDEN_ATTRIBUTE } from '../chrome-shortcut';
import { isBareTarget, type Anchor, type CollectionFile } from '../collection-file';
import type { CanvasHandle } from '../collection-page/canvas/CanvasSurface';
import { MIN_ZOOM, screenToWorld } from '../collection-page/canvas/canvas-geometry';
import { revealInList } from '../collection-page/comments/thread-ui';
import type { ThreadState } from '../collection-page/comments/use-threads';
import type { CanvasRequest, CanvasState } from './canvas-command';
import { canvasRevision, cameraMove, fitDependencies, fitTarget, planLayout, type CanvasBox } from './canvas-layout';

interface Page {
  collection: CollectionFile;
  camera: CanvasHandle | null;
  boxes: CanvasBox[];
  automatic: ReadonlyMap<string, unknown>;
  selection: string[];
  choose: (ids: string[]) => void;
  threads: ThreadState;
  /** The thread list setting, and what shows and closes the sidebar (`guided`: without comment mode). */
  list: { shown: boolean; show: (shown: boolean, guided: boolean) => void };
  unstable: boolean;
  editing: boolean;
  temporary: boolean;
  measured: (id: string) => boolean;
}
export interface CanvasDetail {
  request: CanvasRequest;
  started: number;
  check: () => void;
  linked: (itemId: string) => boolean;
  result?: Promise<CanvasState>;
}

function visible(element: HTMLElement | null) {
  if (
    !element?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
    element.closest('[data-hidden],[inert]')
  )
    return false;
  const rect = element.getBoundingClientRect();
  // An expanded row may extend below the fold. Hit-test its visible portion below the sticky heading.
  const list = element.closest('[data-colab-thread-list]')?.getBoundingClientRect();
  const top = Math.max(rect.top, list ? list.top + 28 : 0);
  const bottom = Math.min(rect.bottom, list?.bottom ?? window.innerHeight);
  return (
    rect.width > 0 &&
    bottom > top &&
    element.contains(document.elementFromPoint(rect.left + rect.width / 2, (top + bottom) / 2))
  );
}

function readState(page: Page, root: HTMLElement, revision: string): CanvasState {
  const { selection, threads } = page;
  const { area, view } = page.camera!.camera();
  const threadId = threads.openId;
  const sidebar = root.querySelector<HTMLElement>('[data-colab-thread-sidebar]');
  const sidebarVisible = !!sidebar?.getClientRects().length;
  let discussion: CanvasState['discussion'] = null;
  if (threadId) {
    const id = CSS.escape(threadId);
    // An element outside an inner scroller still has a dimmed edge pin and can own a visible popup.
    const pin = root.querySelector('[data-colab-pin="' + id + '"][data-open]');
    const panel = document.querySelector<HTMLElement>('[data-colab-discussion="' + id + '"]:not([inert] *)');
    if (pin && visible(panel)) discussion = 'pin';
    else if (
      visible(sidebar?.querySelector<HTMLElement>('[data-colab-thread-row="' + id + '"][aria-expanded="true"]') ?? null)
    )
      discussion = 'sidebar';
    // A pan can leave an open discussion offscreen. Keep its identity without claiming visibility.
  }
  return {
    revision,
    zoom: view.zoom,
    center: screenToWorld(view, { x: area.width / 2, y: area.height / 2 }),
    selection: selection.length <= 8 && selection.join(',').length <= 200 ? selection : [],
    selectionCount: selection.length,
    primary: selection.at(-1) ?? null,
    sidebar: page.list.shown,
    sidebarVisible,
    pinsVisible: threads.pinsVisible,
    threadId,
    discussion,
  };
}

const itemSelector = (id: string) => '[data-colab-item="' + CSS.escape(id) + '"]';
function ready(canvas: HTMLElement, page: Page, id: string, allowOffscreen = false) {
  const item = canvas.querySelector<HTMLElement>(itemSelector(id));
  if (!item) throw Error('not found');
  if (item.querySelector('[data-story-frame-status="missing"],[data-story-frame-status="error"]'))
    throw Error('frame unavailable');
  if (allowOffscreen) {
    const area = canvas.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    if (box.right <= area.left || box.left >= area.right || box.bottom <= area.top || box.top >= area.bottom)
      return true;
  }
  return (
    page.measured(id) &&
    !!item.querySelector('[data-colab-paint="ready"]') &&
    !item.querySelector('[data-colab-placeholder]')
  );
}
function clipped(canvas: HTMLElement, target: ReturnType<typeof fitTarget>) {
  const area = canvas.getBoundingClientRect();
  const outside = (selector: string) => {
    const box = canvas.querySelector(selector)?.getBoundingClientRect();
    if (!box?.width || !box.height) throw Error('not visible');
    return (
      box.left < area.left - 0.5 ||
      box.top < area.top - 0.5 ||
      box.right > area.right + 0.5 ||
      box.bottom > area.bottom + 0.5
    );
  };
  return (
    target.members.some((b) => outside(itemSelector(b.id))) ||
    [...target.sections.keys()].some(
      (id) =>
        outside('[data-colab-section="' + CSS.escape(id) + '"]') ||
        outside('[data-colab-section-bar="' + CSS.escape(id) + '"]'),
    )
  );
}

async function operate(
  root: HTMLElement,
  canvas: HTMLElement,
  detail: CanvasDetail,
  read: () => Page,
  interrupted: () => boolean,
) {
  const { command: cmd, revision } = detail.request;
  const collection = read().collection;
  if ((await canvasRevision(collection)) !== revision) throw Error('layout changed');
  const first = read();
  const { threads, selection } = first;
  const state = (page: Page) => readState(page, root, revision);
  const changes = cmd.action !== 'state' && cmd.action !== 'plan-layout';
  const check = () => {
    detail.check();
    const p = read();
    if (interrupted() || !canvas.isConnected || !p.camera) throw Error('interrupted');
    if (p.collection !== collection || p.unstable) throw Error('layout changed');
    if (p.camera.camera().pending || canvas.matches('[data-panning],[data-selecting],[data-space],[data-interacting]'))
      throw Error('busy');
    if (changes && p.editing) throw Error('busy');
    if (cmd.action !== 'select' && selection !== p.selection) throw Error('interrupted');
    return p;
  };
  let ended = false;
  const active = () => {
    if (ended) return false;
    try {
      check();
      return true;
    } catch {
      return false;
    }
  };
  const paint = async () => {
    await new Promise(requestAnimationFrame);
    check();
    await new Promise(requestAnimationFrame);
    return check();
  };
  check();
  const camera = first.camera!;
  const { view, area } = camera.camera();
  if (cmd.action === 'state') return state(first);
  if ((!area.width || !area.height) && cmd.action !== 'sidebar') throw Error('not visible');
  if (cmd.action === 'plan-layout') {
    const settled = await paint();
    if (
      settled.temporary ||
      settled.boxes.some((b) => !ready(canvas, settled, b.id)) ||
      JSON.stringify(first.boxes) !== JSON.stringify(settled.boxes)
    )
      throw Error('unmeasured');
    return { ...state(settled), ...planLayout(cmd, collection, settled.boxes) };
  }
  const hasFrame = (anchor?: Anchor) => {
    if (!anchor || anchor.type === 'collection') return false;
    const item = canvas.querySelector(itemSelector(anchor.itemId));
    return !!item && !item.querySelector('[data-story-frame-status=error],[data-story-frame-status=missing]');
  };
  const focused = document.activeElement;
  if (
    (cmd.action === 'sidebar' && cmd.mode === 'close' && focused?.closest('[data-colab-thread-sidebar]')) ||
    (cmd.action !== 'sidebar' && focused?.closest('[data-colab-pin],[data-colab-discussion]')) ||
    (cmd.action === 'discussion' && focused?.closest('[data-colab-thread-sidebar]')) ||
    (threads.reveal && hasFrame(threads.threads.find((t) => t.id === threads.reveal?.id)?.anchor)) ||
    focused?.matches('textarea,input,[contenteditable=true],iframe') ||
    window.parent.document.activeElement?.matches('textarea,input,[contenteditable=true]')
  )
    throw Error('busy');
  // Even an unrelated frame can mount later and enrich its selector-only pin, or replay an explicit Live story.
  if (
    threads.threads.some((t) => t.anchor.type === 'element' && isBareTarget(t.anchor.target)) ||
    canvas.querySelector(
      '[data-story-frame-live]:not([data-colab-auto-live]):not(:has(iframe[data-story-frame-iframe]))',
    )
  )
    throw Error('unsafe view');
  try {
    if (cmd.action === 'fit') {
      const upstream = fitDependencies(
        collection.items,
        first.automatic,
        fitTarget(cmd, first.boxes, selection).members,
      );
      let page = first;
      for (;;) {
        const target = fitTarget(cmd, page.boxes, selection);
        const next = cameraMove(cmd, view, camera.camera().area, target);
        const current = camera.camera().view;
        if (current.x !== next.x || current.y !== next.y || current.zoom !== next.zoom) camera.guide(next);
        page = await paint();
        const now = camera.camera();
        if (now.view.x !== next.x || now.view.y !== next.y || now.view.zoom !== next.zoom) throw Error('interrupted');
        const after = fitTarget(cmd, page.boxes, selection);
        const expected = cameraMove(cmd, view, now.area, after);
        // A late size above an automatic row can move the target even after its own document is ready.
        if (
          upstream.some((id) => {
            if (ready(canvas, page, id)) return false;
            if (canvas.querySelector(itemSelector(id) + ' [data-story-frame-status=idle]')) throw Error('unmeasured');
            return true;
          })
        )
          continue;
        if (
          expected.x === next.x &&
          expected.y === next.y &&
          expected.zoom === next.zoom &&
          after.members.every((b) => ready(canvas, page, b.id, next.zoom === MIN_ZOOM))
        )
          return { ...state(page), clipped: clipped(canvas, after) };
      }
    }
    if (cmd.action === 'zoom' || cmd.action === 'pan') {
      const next = cameraMove(cmd, view, area);
      camera.guide(next);
      const page = await paint();
      const now = camera.camera().view;
      if (now.x !== next.x || now.y !== next.y || now.zoom !== next.zoom) throw Error('interrupted');
      return state(page);
    }
    if (cmd.action === 'select') {
      const ids = cmd.itemIds.split(',');
      if (ids.some((id) => !first.boxes.some((b) => b.id === id))) throw Error('not found');
      flushSync(() => first.choose(ids));
      let page = await paint();
      while (!detail.linked(ids.at(-1)!)) page = await paint();
      if (
        page.selection.join(',') !== cmd.itemIds ||
        ids.some((id) => !canvas.querySelector(itemSelector(id) + '[data-selected]'))
      )
        throw Error('not confirmed');
      return state(page);
    }
    const open = cmd.mode === 'open';
    const { pinsVisible, pinPreference, setPinsVisible } = threads;
    const list = first.list;
    const hasItem = (anchor?: Anchor) =>
      !!anchor && anchor.type !== 'collection' && !!canvas.querySelector(itemSelector(anchor.itemId));
    // Closing the sidebar also closes a thread that only shows there.
    const openAnchor = threads.threads.find((t) => t.id === threads.openId)?.anchor;
    const keptThread =
      cmd.action === 'sidebar' && !open && (pinPreference === false || !hasItem(openAnchor)) ? null : threads.openId;
    const keepPopup = cmd.action === 'sidebar' && state(first).discussion === 'pin';
    if (cmd.action === 'sidebar') {
      if (open && document.documentElement.hasAttribute(CHROME_HIDDEN_ATTRIBUTE)) throw Error('not visible');
      const before = state(first);
      if (open ? before.sidebarVisible : !before.sidebar && !before.sidebarVisible) return before;
      flushSync(() => list.show(open, true));
      if (open && keepPopup) {
        const pin = canvas.querySelector('[data-colab-pin="' + CSS.escape(threads.openId!) + '"][data-open]');
        if (!pin || !canvas.clientWidth) {
          flushSync(() => list.show(list.shown, true));
          throw Error('not visible');
        }
        camera.reveal(pin.getBoundingClientRect(), true);
      }
    } else if (cmd.action === 'pins') {
      const show = cmd.mode === 'show';
      if (pinPreference === show) return state(first);
      // An implicit default can already look right, but must survive the next discussion.
      flushSync(() => setPinsVisible(show));
    } else {
      const thread = threads.threads.find((t) => t.id === cmd.threadId);
      if (!thread) throw Error('not found');
      const listOnly = pinPreference === false || !hasFrame(thread.anchor);
      if (open && listOnly && !state(first).sidebarVisible) {
        if (pinPreference === false) throw Error('pins hidden');
        // The sidebar shows for a thread on the whole collection or on a removed story while it is open.
        if (hasItem(thread.anchor) || document.documentElement.hasAttribute(CHROME_HIDDEN_ATTRIBUTE))
          throw Error('not visible');
      }
      if (!open && threads.openId && threads.openId !== cmd.threadId) throw Error('navigation changed');
      if (!open && !threads.openId) return state(first);
      if (open && threads.openId === cmd.threadId) {
        const current = state(first);
        if (current.discussion === (listOnly ? 'sidebar' : 'pin')) return current;
        if (listOnly) {
          const list = root.querySelector<HTMLElement>('[data-colab-thread-list]');
          const row = list?.querySelector<HTMLElement>('[data-colab-thread-row="' + CSS.escape(cmd.threadId) + '"]');
          if (!list || !row?.parentElement) throw Error('not visible');
          revealInList(row.parentElement, list);
          return state(await paint());
        }
      }
      flushSync(() => {
        if (!open) threads.open(null);
        else if (listOnly) threads.open(cmd.threadId, true);
        else threads.jump(cmd.threadId, active);
      });
    }
    let page = await paint();
    while (page.threads.reveal?.active === active) {
      const id = page.threads.openId;
      const anchor = page.threads.threads.find((thread) => thread.id === id)?.anchor;
      if (!hasFrame(anchor)) break;
      page = await paint();
    }
    if (
      cmd.action === 'sidebar' &&
      (page.threads.openId !== keptThread ||
        page.threads.pinsVisible !== pinsVisible ||
        (keepPopup && state(page).discussion !== 'pin'))
    )
      throw Error('not confirmed');
    if (cmd.action === 'pins' && page.threads.pinPreference !== (cmd.mode === 'show')) throw Error('not confirmed');
    if (cmd.action !== 'sidebar' && page.list.shown !== list.shown) throw Error('not confirmed');
    if (page.threads.mode && !threads.mode) throw Error('not confirmed');
    return state(page);
  } finally {
    ended = true;
    const pending = read().threads.reveal;
    if (pending?.active === active) threads.revealed(pending.n);
  }
}

export function useCanvasGuide(ref: RefObject<HTMLElement>, read: () => Page) {
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  });
  useLayoutEffect(() => {
    const root = ref.current;
    if (
      !root ||
      window.frameElement?.id !== 'storybook-preview-iframe' ||
      !document.querySelector('meta[name="colab-guidance"]')
    )
      return;
    const life = new AbortController();
    let lastInput = 0;
    const interrupt = () => {
      lastInput = Date.now();
    };
    const listen = (doc: Document, signal: AbortSignal) => {
      for (const name of ['pointerdown', 'keydown', 'beforeinput', 'wheel', 'colab-frame-press'])
        doc.addEventListener(name, interrupt, { capture: true, passive: true, signal });
    };
    // Eviction of an offscreen story hides its document without hiding the manager.
    document.addEventListener('visibilitychange', interrupt, { signal: life.signal });
    listen(document, life.signal);
    listen(window.parent.document, life.signal);
    root.addEventListener(
      'colab-guide-canvas',
      (event) => {
        const canvas = event.target;
        if (!(canvas instanceof HTMLElement) || !canvas.matches('[data-colab-canvas]') || root.closest('[inert]'))
          return;
        const detail = (event as CustomEvent<CanvasDetail>).detail;
        const pending = new AbortController();
        // A fit can wake other frames while it waits for final measurements.
        const seen = new WeakSet<Document>();
        const watch = (frame: HTMLIFrameElement) => {
          const doc = frame.contentDocument;
          if (!doc || seen.has(doc)) return;
          seen.add(doc);
          listen(doc, pending.signal);
        };
        canvas.addEventListener(
          'load',
          (event) => {
            if (event.target instanceof HTMLIFrameElement) watch(event.target);
          },
          { capture: true, signal: pending.signal },
        );
        const watchFrames = () => {
          for (const frame of canvas.querySelectorAll('iframe')) watch(frame);
        };
        watchFrames();
        detail.result = operate(
          root,
          canvas,
          detail,
          () => latest.current(),
          () => {
            watchFrames();
            return life.signal.aborted || lastInput >= detail.started;
          },
        ).finally(() => pending.abort());
      },
      { signal: life.signal },
    );
    return () => life.abort();
  }, [ref]);
}
