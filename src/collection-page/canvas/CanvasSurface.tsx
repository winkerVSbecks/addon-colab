/**
 * The collection page's canvas: an area that pans and zooms, with the story frames placed on it at
 * their world positions. Plain positioned elements under one CSS transform (`translate(x, y) scale(zoom)`).
 *
 * - Pan: drag the background, drag anywhere with the middle button or while Space is held, scroll
 *   (Shift+scroll goes sideways), or the arrow keys while the canvas itself has focus.
 * - Zoom (10% to 400%): pinch or Ctrl/⌘+scroll around the pointer, the toolbar's zoom controls, or
 *   + and − (0 for 100%, Shift+1 to fit) while focus is on the canvas and not in a text box.
 * - Pan and zoom are kept for the browser tab (sessionStorage), never in the file. The first visit
 *   zooms to fit.
 * - Frames load near the visible area and unload far from it: the area is their observer root (`data-story-frame-root`).
 * - Jumping to a thread fits its story in view (`focus`: a short pan and zoom, up to 100%).
 * - Anything that scrolls "the stories' scroller" to bring something into view (a focused control,
 *   a pin inside a story) pans instead: `scrollIntoScroller` sends a `PAN_EVENT` to an element marked
 *   `data-colab-pan`, and a browser scroll of the area (focus) is turned into a pan.
 * - Tab moves through the stories in reading order (top to bottom, left to right), not the order
 *   their elements were added in, then to the floating controls (`controls`, the zoom panel).
 * - The floating controls sit over the area, outside the part that pans and zooms. Presses and the
 *   wheel on them never pan, and focusing them never pans. They fade out while a story's size label
 *   (shown while its width or height is set) would be under them.
 */
import React, {
  forwardRef,
  useMemo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';

import { ThemeProvider, styled, useTheme } from 'storybook/theming/emotion';

import { resolveTheme } from '../../ui-theme';

import { CANVAS_MOVED_EVENT, PAN_EVENT, type PanEventDetail } from '../comments/frame-geometry';
import { isTyping } from '../comments/use-threads';
import { storyFrameQueue } from '../frame/load-queue';
import { isCollectionParked } from '../parked';
import { type CanvasBackground, DEFAULT_CANVAS_BACKGROUND, canvasColors, canvasScheme } from './canvas-background';
import {
  type Point,
  type Rect,
  START_VIEWPORT,
  type Size,
  type Viewport,
  dotGrid,
  fitViewport,
  focusViewport,
  panBy,
  parseStoredViewport,
  screenToWorld,
  stepZoom,
  tweenViewport,
  viewportStorageKey,
  wheelDeltaToPixels,
  wheelZoomFactor,
  zoomAt,
} from './canvas-geometry';

/** While the view pans or zooms, stories wait this long after the last move before they boot. */
const MOVE_SETTLE_MS = 150;
/** The arrow keys pan this far (screen px), and with Shift. */
const KEY_PAN = 50;
const KEY_PAN_LARGE = 200;
/** Margin kept around something brought into view (screen px). */
const REVEAL_MARGIN = 24;
/** How long `focus` takes to move the view. */
const FOCUS_MS = 240;

/** What the page can do with the canvas. */
export interface CanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  /** To 100%, around the middle of the area. */
  resetZoom: () => void;
  /** Shows every story. */
  fit: () => void;
  /** The world point under a client point (e.g. where something was dropped). */
  worldAt: (client: Point) => Point;
  /** The current zoom. */
  zoom: () => number;
  /** Pans so that a client rect is in view (with a margin), moving as little as possible. */
  reveal: (client: ClientBox) => void;
  /**
   * Pans and zooms so a client rect (a story) fits in view, centred, at up to 100%: a short move,
   * or at once with reduced motion. Any other pan or zoom stops it.
   */
  focus: (client: ClientBox) => void;
}

type ClientBox = { left: number; top: number; width: number; height: number };

interface CanvasSurfaceProps {
  collectionId: string;
  label: string;
  /** The world box around every story, for zoom to fit; undefined while there are none. */
  bounds: () => Rect | undefined;
  /** Ids of the stories in reading order, for Tab. */
  readingOrder: () => readonly string[];
  /** Something is being moved or resized: live stories let the pointer through. */
  interacting: boolean;
  /** Drop target highlight. */
  dropActive: boolean;
  /**
   * Floating controls (the zoom panel), fixed over the area, given the current zoom. Controls that
   * take presses must carry `data-colab-canvas-controls`. Rendered with the surface, so the zoom they show changes in the
   * same frame as the picture.
   */
  controls?: (zoom: number) => React.ReactNode;
  /** The dot grid and the colour behind the stories (the person's own setting). */
  background?: CanvasBackground;
  children: React.ReactNode;
}

/** The floating controls' marker: nothing on them pans the canvas. */
const CONTROLS = '[data-colab-canvas-controls]';

const Root = styled.div(({ theme }) => ({
  position: 'relative',
  flex: '1 1 auto',
  minWidth: 0,
  minHeight: 0,
  overflow: 'hidden',
  outline: 'none',
  cursor: 'grab',
  touchAction: 'none',
  // A dot in the middle of each tile (so the tile edges are clear and no seams show at any size);
  // tile size and position follow the view (`gridStyle`), colours the background setting (`fillStyle`).
  backgroundColor: 'var(--colab-canvas-fill)',
  '&[data-dots]': {
    backgroundImage: 'radial-gradient(circle at center, var(--colab-canvas-dot) 1px, transparent 1.5px)',
  },
  '&[data-panning]': { cursor: 'grabbing' },
  '&[data-space]': { cursor: 'grab' },
  '&:focus-visible, &[data-drop-active]': { boxShadow: `inset 0 0 0 2px ${theme.color.secondary}` },
  // Frozen stories take no input: the pointer pans and zooms the canvas and drops land on it. Once
  // frozen, a paused iframe takes the pointer so element pickers can see into it, and passes the
  // wheel on to the canvas (frame/paused-frame.ts). While a story is moved or resized, or anything
  // is dragged (a story from the sidebar, from its start) or panned, every story lets it through.
  '& [data-story-frame]:not([data-story-frame-live]) iframe:not([data-story-frame-open])': { pointerEvents: 'none' },
  '&[data-interacting] iframe, &[data-panning] iframe, &[data-space] iframe': { pointerEvents: 'none' },
  [`& ${CONTROLS}[data-colab-covered]`]: { opacity: 0, pointerEvents: 'none' },
}));

const Surface = styled.div({
  position: 'absolute',
  top: 0,
  left: 0,
  width: 0,
  height: 0,
  transformOrigin: '0 0',
});

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

function tabbables(container: Element): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      element.getAttribute('aria-hidden') !== 'true' &&
      !element.closest('[inert]') &&
      element.getClientRects().length > 0,
  );
}

function readStoredViewport(collectionId: string): Viewport | undefined {
  try {
    return parseStoredViewport(sessionStorage.getItem(viewportStorageKey(collectionId)));
  } catch {
    return undefined;
  }
}

function transformOf(view: Viewport): string {
  return `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
}

/** The background dot grid's tile size and position for a view. */
function gridStyle(view: Viewport): { backgroundSize: string; backgroundPosition: string } {
  const grid = dotGrid(view);
  return { backgroundSize: `${grid.size}px ${grid.size}px`, backgroundPosition: `${grid.x}px ${grid.y}px` };
}

/** The colour behind the stories and of the dots, from the background setting and the theme. */
function fillStyle(background: CanvasBackground, theme: { background: { app: string }; appBorderColor: string }) {
  const colors = canvasColors(background.fill, { color: theme.background.app, dot: theme.appBorderColor });
  return { ['--colab-canvas-fill' as string]: colors.color, ['--colab-canvas-dot' as string]: colors.dot };
}

export const CanvasSurface = forwardRef<CanvasHandle, CanvasSurfaceProps>(function CanvasSurface(
  {
    collectionId,
    label,
    bounds,
    readingOrder,
    interacting,
    dropActive,
    controls,
    background = DEFAULT_CANVAS_BACKGROUND,
    children,
  },
  ref,
) {
  const theme = useTheme();
  // On a fixed background colour, what is drawn on the canvas uses the theme that reads on it. Always
  // the same provider, so changing the background never remounts (and reloads) the stories.
  const scheme = canvasScheme(background.fill);
  const contentTheme = useMemo(() => (scheme && scheme !== theme.base ? resolveTheme(scheme) : theme), [scheme, theme]);
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const stored = useRef(readStoredViewport(collectionId));
  // The viewport lives in a ref (so a pan can be applied at once, mid-event, and read back by the
  // code that asked for it) and is mirrored into state for rendering.
  const viewRef = useRef<Viewport>(stored.current ?? START_VIEWPORT);
  const [view, setViewState] = useState<Viewport>(viewRef.current);
  const [panning, setPanning] = useState(false);
  const [space, setSpace] = useState(false);
  const latest = useRef({ bounds, readingOrder });
  latest.current = { bounds, readingOrder };

  // The running `focus` move: its frame and where it ends.
  const move = useRef<{ frame: number; to: Viewport } | null>(null);

  const applyView = useCallback((next: Viewport) => {
    const current = viewRef.current;
    if (current.x === next.x && current.y === next.y && current.zoom === next.zoom) return;
    viewRef.current = next;
    if (surfaceRef.current) surfaceRef.current.style.transform = transformOf(next);
    const root = rootRef.current;
    if (root) {
      root.style.setProperty('--colab-unzoom', String(1 / next.zoom));
      Object.assign(root.style, gridStyle(next));
      root.dispatchEvent(new Event(CANVAS_MOVED_EVENT, { bubbles: true }));
    }
    storyFrameQueue.hold(MOVE_SETTLE_MS);
    setViewState(next);
  }, []);

  const setView = useCallback(
    (next: Viewport) => {
      if (move.current) cancelAnimationFrame(move.current.frame);
      move.current = null;
      applyView(next);
    },
    [applyView],
  );
  useEffect(() => () => cancelAnimationFrame(move.current?.frame ?? 0), []);

  useEffect(() => {
    try {
      sessionStorage.setItem(viewportStorageKey(collectionId), JSON.stringify(view));
    } catch {
      // Storage unavailable: the view is simply not kept.
    }
  }, [collectionId, view]);

  const size = useCallback((): Size => {
    const root = rootRef.current;
    return { width: root?.clientWidth ?? 0, height: root?.clientHeight ?? 0 };
  }, []);

  const fit = useCallback(() => {
    const box = latest.current.bounds();
    const area = size();
    if (!box || !area.width || !area.height) return setView(START_VIEWPORT);
    setView(fitViewport(box, area));
  }, [setView, size]);

  // The first visit (nothing kept for this tab) zooms to fit, once the stories have been laid out.
  const fitted = useRef(!!stored.current);
  useLayoutEffect(() => {
    if (fitted.current) return;
    const area = size();
    if (!area.width || !area.height) return;
    if (!latest.current.bounds()) return;
    fitted.current = true;
    fit();
  });

  const zoomAround = useCallback(
    (zoom: (current: number) => number, anchor?: Point) => {
      const area = size();
      const current = viewRef.current;
      setView(zoomAt(current, anchor ?? { x: area.width / 2, y: area.height / 2 }, zoom(current.zoom)));
    },
    [setView, size],
  );

  const reveal = useCallback(
    (client: ClientBox) => {
      const root = rootRef.current;
      if (!root) return;
      const box = root.getBoundingClientRect();
      const along = (start: number, length: number, viewStart: number, viewLength: number) => {
        const from = viewStart + REVEAL_MARGIN;
        const to = viewStart + viewLength - REVEAL_MARGIN;
        if (start >= from && start + length <= to) return 0;
        if (length > to - from || start < from) return from - start;
        return to - (start + length);
      };
      const dx = along(client.left, client.width, box.left, root.clientWidth);
      const dy = along(client.top, client.height, box.top, root.clientHeight);
      if (dx || dy) setView(panBy(viewRef.current, dx, dy));
    },
    [setView],
  );

  const focus = useCallback(
    (client: ClientBox) => {
      const root = rootRef.current;
      const area = size();
      if (!root || !area.width || !area.height) return;
      const box = root.getBoundingClientRect();
      const from = viewRef.current;
      const world = {
        x: (client.left - box.left - from.x) / from.zoom,
        y: (client.top - box.top - from.y) / from.zoom,
        width: client.width / from.zoom,
        height: client.height / from.zoom,
      };
      const to = focusViewport(world, area);
      const near = (a: Viewport, b: Viewport) =>
        Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 1e-3;
      if (move.current && near(move.current.to, to)) return;
      if (near(from, to) || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setView(to);
      if (move.current) cancelAnimationFrame(move.current.frame);
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / FOCUS_MS);
        const eased = 1 - (1 - t) ** 3;
        applyView(tweenViewport(from, to, area, eased));
        if (t < 1 && move.current) move.current.frame = requestAnimationFrame(step);
        else move.current = null;
      };
      move.current = { frame: requestAnimationFrame(step), to };
    },
    [applyView, setView, size],
  );

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomAround((zoom) => stepZoom(zoom, 1)),
      zoomOut: () => zoomAround((zoom) => stepZoom(zoom, -1)),
      resetZoom: () => zoomAround(() => 1),
      fit,
      worldAt: (client) => {
        const box = rootRef.current?.getBoundingClientRect();
        return screenToWorld(viewRef.current, { x: client.x - (box?.left ?? 0), y: client.y - (box?.top ?? 0) });
      },
      zoom: () => viewRef.current.zoom,
      reveal,
      focus,
    }),
    [zoomAround, fit, reveal, focus],
  );

  // While a story's width or height is set (drag or keys) its size label shows; the floating controls fade
  // out whenever it would be under them. Checked every frame while a label is on the canvas.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const controls = root.querySelector(CONTROLS);
      const label = root.querySelector('[data-colab-width-label], [data-colab-height-label]');
      const a = controls?.getBoundingClientRect();
      const b = label?.getBoundingClientRect();
      const covered = !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      controls?.toggleAttribute('data-colab-covered', covered);
      if (label) frame = requestAnimationFrame(check);
    };
    const observer = new MutationObserver(() => {
      if (!frame) check();
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  // Wheel: pan, or zoom around the pointer with Ctrl/⌘ (and a trackpad pinch). Not passive, so the
  // preview never scrolls. A wheel a story's comment layer already used (inner scroll) is left alone.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if ((event.target as Element | null)?.closest?.(CONTROLS)) return;
      const box = root.getBoundingClientRect();
      const dx = wheelDeltaToPixels(event.deltaX, event.deltaMode, root.clientWidth);
      const dy = wheelDeltaToPixels(event.deltaY, event.deltaMode, root.clientHeight);
      if (event.ctrlKey || event.metaKey) {
        const anchor = { x: event.clientX - box.left, y: event.clientY - box.top };
        // A native wheel listener's update would render at a lower priority, possibly a frame after the
        // transform (set at once in setView): render now, so the zoom panel's % keeps up.
        flushSync(() => zoomAround((zoom) => zoom * wheelZoomFactor(dy), anchor));
        return;
      }
      // Shift turns a vertical wheel sideways where the system has not already done so.
      if (event.shiftKey && dx === 0) setView(panBy(viewRef.current, -dy, 0));
      else setView(panBy(viewRef.current, -dx, -dy));
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [setView, zoomAround]);

  // Scrolling the area (focus moving to something off screen, `scrollIntoScroller`) pans instead.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onScroll = () => {
      const { scrollLeft, scrollTop } = root;
      if (!scrollLeft && !scrollTop) return;
      root.scrollLeft = 0;
      root.scrollTop = 0;
      setView(panBy(viewRef.current, -scrollLeft, -scrollTop));
    };
    const onPan = (event: Event) => {
      const { dx, dy } = (event as CustomEvent<PanEventDetail>).detail;
      setView(panBy(viewRef.current, -dx, -dy));
    };
    root.addEventListener('scroll', onScroll);
    root.addEventListener(PAN_EVENT, onPan);
    return () => {
      root.removeEventListener('scroll', onScroll);
      root.removeEventListener(PAN_EVENT, onPan);
    };
  }, [setView]);

  // Space held (outside text boxes and buttons): drag anywhere to pan.
  const spaceRef = useRef(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.repeat || isTyping(event) || isCollectionParked()) return;
      const target = event.target as Element | null;
      if (target?.closest('button, a, [role="switch"], [role="slider"], [role="menuitemradio"]')) return;
      spaceRef.current = true;
      setSpace(true);
      if (rootRef.current?.contains(target) || target === document.body) event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== ' ') return;
      spaceRef.current = false;
      setSpace(false);
    };
    const onBlur = () => {
      spaceRef.current = false;
      setSpace(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Pan by dragging: the background with the main button, or anywhere with the middle button or Space.
  const onPointerDownCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (target.closest(CONTROLS)) return;
    const onBackground = target === rootRef.current || target === surfaceRef.current;
    const anywhere = event.button === 1 || (event.button === 0 && spaceRef.current);
    if (!anywhere && !(onBackground && event.button === 0)) return;
    event.preventDefault();
    event.stopPropagation();
    const root = rootRef.current!;
    root.focus({ preventScroll: true });
    root.setPointerCapture(event.pointerId);
    let last = { x: event.clientX, y: event.clientY };
    setPanning(true);
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      setView(panBy(viewRef.current, move.clientX - last.x, move.clientY - last.y));
      last = { x: move.clientX, y: move.clientY };
    };
    const onEnd = (end: PointerEvent) => {
      if (end.pointerId !== event.pointerId) return;
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onEnd);
      root.removeEventListener('pointercancel', onEnd);
      setPanning(false);
    };
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onEnd);
    root.addEventListener('pointercancel', onEnd);
  };

  // Keys: arrows pan while the canvas itself has focus; + − 0 Shift+1 zoom anywhere on it outside text boxes.
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (isTyping(event.nativeEvent)) return;
    const target = event.target as Element;
    if (target.closest('[role="slider"], [role="menu"], [role="dialog"]')) return;
    if (target === rootRef.current) {
      const step = event.shiftKey ? KEY_PAN_LARGE : KEY_PAN;
      const pan = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[
        event.key
      ];
      if (pan) {
        event.preventDefault();
        setView(panBy(viewRef.current, pan[0]!, pan[1]!));
        return;
      }
    }
    const zoom = { '+': 1, '=': 1, '-': -1 }[event.key] as 1 | -1 | undefined;
    if (zoom) {
      event.preventDefault();
      zoomAround((current) => stepZoom(current, zoom));
    } else if (event.key === '0') {
      event.preventDefault();
      zoomAround(() => 1);
    } else if (event.code === 'Digit1' && event.shiftKey) {
      // Shift+1, as in design tools; a plain 1 is Storybook's own "focus the sidebar" shortcut.
      event.preventDefault();
      fit();
    }
  };

  // Tab follows the reading order of the stories; inside a story it follows the story's own order.
  const onKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    const root = rootRef.current;
    const active = document.activeElement as HTMLElement | null;
    if (!root || !active) return;
    const back = event.shiftKey;
    const itemOf = (id: string) => root.querySelector(`[data-colab-item="${CSS.escape(id)}"]`);
    const order = latest.current.readingOrder();
    const focusItem = (from: number, step: 1 | -1): boolean => {
      for (let index = from; index >= 0 && index < order.length; index += step) {
        const element = itemOf(order[index]!);
        const list = element ? tabbables(element) : [];
        const next = step > 0 ? list[0] : list.at(-1);
        if (next) {
          next.focus();
          return true;
        }
      }
      return false;
    };
    const controlsList = () => {
      const element = root.querySelector(CONTROLS);
      return element ? tabbables(element) : [];
    };
    if (active === root) {
      if (back) return;
      if (focusItem(0, 1)) event.preventDefault();
      return;
    }
    // Shift+Tab from the first floating control: the last story in reading order.
    if (back && active.closest(CONTROLS) && controlsList()[0] === active) {
      event.preventDefault();
      if (!focusItem(order.length - 1, -1)) root.focus();
      return;
    }
    const item = active.closest('[data-colab-item]');
    if (!item || !root.contains(item)) return;
    const list = tabbables(item);
    const at = list.indexOf(active);
    if (at === -1) return;
    if (back ? at > 0 : at < list.length - 1) return;
    event.preventDefault();
    const index = order.indexOf(item.getAttribute('data-colab-item')!);
    if (focusItem(index + (back ? -1 : 1), back ? -1 : 1)) return;
    if (back) {
      root.focus();
      return;
    }
    // After the last story: the floating controls, then whatever comes after the canvas on the page.
    const first = controlsList()[0];
    if (first) {
      first.focus();
      return;
    }
    const after = tabbables(document.body).find(
      (element) =>
        !root.contains(element) && !!(root.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
    after?.focus();
  };

  // Shift+Tab from after the canvas lands on the last story in reading order, not the last in the DOM.
  // Only for Shift+Tab itself: focus coming back from elsewhere (a closing popover) stays where it goes.
  const shiftTabAt = useRef(0);
  // A press focuses what it lands on; that must not pan the story away from under the pointer.
  const pressedAt = useRef(-Infinity);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && event.shiftKey) shiftTabAt.current = performance.now();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      // A press on the floating controls focuses nothing on the canvas: what is focused next (by a
      // key or a script) is still brought into view.
      if (rootRef.current?.contains(target) && !target.closest?.(CONTROLS)) pressedAt.current = performance.now();
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);
  const onFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    const from = event.relatedTarget as Node | null;
    const target = event.target as HTMLElement;
    const byShiftTab = performance.now() - shiftTabAt.current < 300;
    if (root && from && byShiftTab && !root.contains(from) && target !== root && !target.closest(CONTROLS)) {
      const fromAfter = !!(root.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);
      const order = latest.current.readingOrder();
      if (fromAfter && order.length) {
        for (const id of [...order].reverse()) {
          const element = root.querySelector(`[data-colab-item="${CSS.escape(id)}"]`);
          const last = element ? tabbables(element).at(-1) : undefined;
          if (last) {
            if (last !== target) last.focus();
            break;
          }
        }
      }
    }
    // Whatever gets focus on the canvas from the keyboard (or a script) is brought into view by
    // panning; focus from a press is left where it is.
    if (performance.now() - pressedAt.current < 500) return;
    const focused = document.activeElement;
    if (focused && focused !== root && root?.contains(focused) && !focused.closest(CONTROLS)) {
      reveal(focused.getBoundingClientRect());
    }
  };

  return (
    <Root
      ref={rootRef}
      data-colab-collection-scroller=""
      data-colab-canvas=""
      data-colab-pan=""
      data-story-frame-root=""
      data-panning={panning ? '' : undefined}
      data-space={space ? '' : undefined}
      data-interacting={interacting ? '' : undefined}
      data-drop-active={dropActive ? '' : undefined}
      data-dots={background.dots ? '' : undefined}
      data-colab-canvas-fill={background.fill}
      tabIndex={0}
      role="region"
      aria-roledescription="canvas"
      aria-label={label}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - 0 Shift+1"
      style={{
        ['--colab-unzoom' as string]: String(1 / view.zoom),
        ...gridStyle(view),
        ...fillStyle(background, theme),
      }}
      onPointerDownCapture={onPointerDownCapture}
      onKeyDown={onKeyDown}
      onKeyDownCapture={onKeyDownCapture}
      onFocus={onFocus}
    >
      <ThemeProvider theme={contentTheme}>
        <Surface ref={surfaceRef} data-view="canvas" style={{ transform: transformOf(view) }}>
          {children}
        </Surface>
        {controls?.(view.zoom)}
      </ThemeProvider>
    </Root>
  );
});
