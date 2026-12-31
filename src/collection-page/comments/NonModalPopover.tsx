/**
 * A popover that leaves the rest of the page usable: Storybook's `Popover` look, placed next to its
 * anchor (to the right, else to the left, kept inside the window), in a portal so the frame's
 * clipping doesn't cut it.
 *
 * Storybook's `PopoverProvider` is modal (react-aria): while it is open, everything else on the page
 * is inert and a press outside only closes it. That blocked the thread sidebar while a new thread
 * was being written. Here a press outside goes on to whatever it was meant for, and the owner is
 * told (`onClose('outside', target)`) so it can decide what happens to its content. Escape closes
 * it too (`onClose('escape')`) and gives focus back to the anchor.
 *
 * A posted discussion (`discussion`) keeps clear of the element it is about (`discussion-place.ts`), and can be
 * moved by its header: it then stays where it was put until it closes or is put back.
 */
import React, { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { Popover } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

import {
  type Box,
  clearSide,
  placeContent,
  quietPosition,
  sidePosition,
  storyContent,
  within,
} from './discussion-place';
import { isZoomWheel, passWheelTo } from '../frame/zoom-wheel';
import { CANVAS_MOVED_EVENT, DISCUSSION_MOVED_EVENT } from './frame-geometry';

const GAP = 8;
const MARGIN = 8;

const Positioner = styled.div({
  position: 'fixed',
  left: 0,
  top: 0,
  // Above the page's own layers (pins, sidebar), like Storybook's popovers.
  zIndex: 2147483000,
  outline: 'none',
  '&[data-hidden]': { visibility: 'hidden' },
});

export type CloseReason = 'escape' | 'outside';

interface NonModalPopoverProps {
  /** The element it is placed next to (and which a press on doesn't count as outside). */
  anchor: HTMLElement;
  /** Its accessible name, e.g. "New thread". */
  ariaLabel: string;
  /**
   * The area the anchor can be seen in (the stories' scroller): while the anchor is scrolled out
   * of it, the popover is hidden instead of floating over the rest of the page.
   */
  clip?: Element | null;
  /** Escape was pressed in it, or a press landed outside it and its anchor (`target`). */
  onClose: (reason: CloseReason, target?: Element) => void;
  /** A posted discussion uses the canvas bounds and a scrollable message area, and can be moved. */
  discussion?: boolean;
  children?: ReactNode;
}

/** Where a box of `size` goes next to `anchor`, inside a `view`-sized window: right, else left. */
export function popoverPosition(
  anchor: { left: number; top: number; right: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  let left = anchor.right + GAP;
  if (left + size.width > view.width - MARGIN) left = anchor.left - GAP - size.width;
  left = Math.max(MARGIN, Math.min(left, view.width - MARGIN - size.width));
  const top = Math.max(MARGIN, Math.min(anchor.top, view.height - MARGIN - size.height));
  return { left, top };
}

/** How far an arrow key moves a discussion, and with Shift. */
const NUDGE = 16;
const FAR_NUDGE = 80;
const NUDGES: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** At most this often is the story read again for where it has content, in ms. */
const CONTENT_AGE = 500;
/** How long after the card was placed over a story to read that story again, and how often at most. */
const RECHECK_DELAY = 300;
const MAX_RECHECKS = 20;

/**
 * Where the user moved a pin's discussion to, in the window. By pin, because opening or closing the sidebar
 * draws the same discussion anew; gone once its thread closes.
 */
const movedTo = new WeakMap<HTMLElement, { left: number; top: number }>();

export function NonModalPopover({
  anchor,
  ariaLabel,
  clip,
  onClose,
  discussion = false,
  children,
}: NonModalPopoverProps) {
  const box = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const doc = anchor.ownerDocument;
  const placeNow = useRef(() => {});

  // Follows the anchor as the page scrolls, resizes or re-renders.
  useLayoutEffect(() => {
    const element = box.current;
    const win = doc.defaultView;
    if (!element || !win) return;
    const zoomControls = discussion ? doc.querySelector('[data-colab-canvas-zoom]') : null;
    let focusMessages = discussion && doc.activeElement === anchor && anchor.matches(':focus-visible');
    const setSize = (width: number, height: number) => {
      element.style.setProperty('--discussion-width', width + 'px');
      element.style.setProperty('--discussion-height', Math.min(560, Math.max(0, Math.floor(height))) + 'px');
    };
    const releaseFocus = () => (focusMessages = false);
    if (focusMessages) doc.addEventListener('focusin', releaseFocus);
    let frame = 0;
    let spot: string | undefined;
    let content: { boxes: Box[]; at: number } | undefined;
    let recheck = 0;
    let rechecks = 0;
    // The story can still be rendering, or the canvas moving to it, when the card is first placed over it.
    const recheckContent = () => {
      win.clearTimeout(recheck);
      if (rechecks >= MAX_RECHECKS) return;
      recheck = win.setTimeout(() => {
        rechecks += 1;
        const before = content?.boxes.length;
        content = { boxes: storyContent(iframe), at: performance.now() };
        if (content.boxes.length !== before) spot = undefined;
        place();
        // Two equal readings with something in them: the story has settled.
        if (content.boxes.length && content.boxes.length === before) win.clearTimeout(recheck);
      }, RECHECK_DELAY);
    };
    const iframe = discussion
      ? (anchor.closest('[data-story-frame]')?.querySelector<HTMLIFrameElement>('iframe[data-story-frame-iframe]') ??
        null)
      : null;
    // The element the thread is about, as its pin highlights it.
    const targetArea = () => {
      const before = discussion ? anchor.previousElementSibling : null;
      return before?.matches('[data-colab-pin-area]') ? before : null;
    };
    const place = () => {
      frame = 0;
      const a = anchor.getBoundingClientRect();

      const view = { width: doc.documentElement.clientWidth, height: doc.documentElement.clientHeight };
      const area = clip?.getBoundingClientRect();
      const moved = discussion ? movedTo.get(anchor) : undefined;
      let at: { left: number; top: number };
      if (moved) {
        // It stays where it was put, in the window, while the canvas moves under it.
        setSize(Math.min(320, view.width - 2 * MARGIN), view.height - 2 * MARGIN);
        const b = element.getBoundingClientRect();
        at = {
          left: Math.max(MARGIN, Math.min(moved.left, view.width - MARGIN - b.width)),
          top: Math.max(MARGIN, Math.min(moved.top, view.height - MARGIN - b.height)),
        };
      } else if (discussion) {
        const viewportRight = view.width - 12;
        const toolbarTop = zoomControls?.getBoundingClientRect().top;
        const bounds = {
          left: 12,
          top: (area?.top ?? 0) + 12,
          right: Math.min(viewportRight, Math.max(252, (area?.right ?? view.width) - 8)),
          bottom: Math.min(view.height, area?.bottom ?? view.height, toolbarTop || view.height) - 12,
        };
        const width = Math.max(0, Math.min(320, bounds.right - 12));
        const highlighted = targetArea()?.getBoundingClientRect();
        const target = highlighted && within(highlighted, bounds);
        // On a short canvas, use space over the log if that keeps the pin beside the messages.
        const beside = Math.max(a.right + 24, target ? target.left + target.width + 12 : 0) + width;
        if (Math.max(a.top - bounds.top, bounds.bottom - a.bottom) - 12 < 240 && beside <= viewportRight)
          bounds.right = Math.max(bounds.right, beside);
        const clear = clearSide(a, target, width, bounds);
        setSize(width, clear?.height ?? bounds.bottom - bounds.top);
        const b = element.getBoundingClientRect();
        if (clear) {
          spot = undefined;
          at = sidePosition(clear.side, a, target, b, bounds);
        } else {
          if (!content || performance.now() - content.at > CONTENT_AGE)
            content = { boxes: storyContent(iframe), at: performance.now() };
          const boxes = iframe ? placeContent(content.boxes, iframe.getBoundingClientRect()) : [];
          const quiet = quietPosition(a, target, b, bounds, boxes, spot);
          spot = quiet.spot;
          at = quiet;
          recheckContent();
        }
      } else at = popoverPosition(a, element.getBoundingClientRect(), view);
      element.style.transform = `translate(${Math.round(at.left)}px, ${Math.round(at.top)}px)`;
      element.toggleAttribute('data-moved', !!moved);
      // At review zoom the element can be visible with only the edge of
      // its pin onscreen. Let the composer follow that visible portion.
      const outside =
        !anchor.isConnected ||
        (!moved &&
          area &&
          (Math.max(a.left, area.left) >= Math.min(a.right, area.right) ||
            Math.max(a.top, area.top) >= Math.min(a.bottom, area.bottom)));
      element.toggleAttribute('data-hidden', !!outside);
      if (focusMessages && !outside)
        element.querySelector<HTMLElement>('[data-pin-messages]')?.focus({ preventScroll: true });
    };
    placeNow.current = () => {
      if (frame) win.cancelAnimationFrame(frame);
      place();
    };
    const schedule = () => {
      if (!frame) frame = win.requestAnimationFrame(place);
    };
    place();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    observer.observe(anchor);
    if (clip) observer.observe(clip);
    const highlighted = targetArea();
    if (highlighted) observer.observe(highlighted);
    // A live element can move inside its iframe without resizing the marker.
    const changes = new MutationObserver(schedule);
    changes.observe(anchor, { attributes: true, attributeFilter: ['style'] });
    // On scroll or a canvas pan or zoom, at once: it is never a frame behind its pin (and never
    // hidden after its pin came back into view, which matters to whoever focuses something inside it
    // right after scrolling or panning).
    const onScroll = (event: Event) => {
      if (discussion && (event.target as Element)?.closest?.('[data-colab-thread-sidebar], [data-colab-discussion]'))
        return;
      if (frame) win.cancelAnimationFrame(frame);
      place();
    };
    doc.addEventListener('scroll', onScroll, true);
    doc.addEventListener(CANVAS_MOVED_EVENT, onScroll, true);
    win.addEventListener('resize', schedule);
    return () => {
      if (frame) win.cancelAnimationFrame(frame);
      win.clearTimeout(recheck);
      changes.disconnect();
      doc.removeEventListener('focusin', releaseFocus);
      observer.disconnect();
      doc.removeEventListener('scroll', onScroll, true);
      doc.removeEventListener(CANVAS_MOVED_EVENT, onScroll, true);
      win.removeEventListener('resize', schedule);
    };
  }, [anchor, doc, clip, discussion]);

  useEffect(
    () => () => {
      setTimeout(() => {
        if (!anchor.isConnected || !anchor.hasAttribute('data-open')) movedTo.delete(anchor);
      });
    },
    [anchor],
  );

  // A pinch or Ctrl/Cmd+wheel over it zooms the canvas behind it. Otherwise the browser zooms the whole page,
  // this box with it. Not a React handler: those are passive and can't stop the browser.
  useEffect(() => {
    const element = box.current;
    if (!element || !clip) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.defaultPrevented && isZoomWheel(event) && passWheelTo(clip, event)) event.preventDefault();
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [clip]);

  const move = (to: { left: number; top: number } | null) => {
    if (to) movedTo.set(anchor, to);
    else movedTo.delete(anchor);
    placeNow.current();
    box.current?.dispatchEvent(new Event(DISCUSSION_MOVED_EVENT, { bubbles: true }));
  };
  const drag = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null);
  const endDrag = () => {
    drag.current = null;
    box.current?.removeAttribute('data-moving');
  };
  // By its header, with the pointer; the header's grip takes the arrow keys.
  const dragHandlers: React.HTMLAttributes<HTMLDivElement> = discussion
    ? {
        onPointerDown: (event) => {
          const target = event.target as Element;
          if (event.button !== 0 || !box.current?.contains(target) || !target.closest('[data-discussion-header]'))
            return;
          if (target.closest('button') && !target.closest('[data-discussion-grip]')) return;
          const { left, top } = box.current.getBoundingClientRect();
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left, top };
        },
        onPointerMove: (event) => {
          const from = drag.current;
          const element = box.current;
          if (!from || !element || from.pointer !== event.pointerId) return;
          const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
          if (!element.hasAttribute('data-moving')) {
            if (Math.hypot(dx, dy) < 4) return;
            // Captured, so a story under the pointer doesn't take the moves.
            element.setPointerCapture(event.pointerId);
            element.setAttribute('data-moving', '');
          }
          move({ left: from.left + dx, top: from.top + dy });
        },
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
        onDoubleClick: (event) => {
          const target = event.target as Element;
          if (!target.closest('[data-discussion-header]')) return;
          if (!target.closest('button') || target.closest('[data-discussion-grip]')) move(null);
        },
      }
    : {};
  /** The grip's keys: arrows move the discussion, Enter puts it back beside its pin. */
  const onGripKey = (event: React.KeyboardEvent) => {
    if (!discussion || !(event.target as Element).closest('[data-discussion-grip]')) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const by = NUDGES[event.key];
    if (!by && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    if (!by) return move(null);
    const { left, top } = box.current!.getBoundingClientRect();
    const step = event.shiftKey ? FAR_NUDGE : NUDGE;
    move({ left: left + by[0] * step, top: top + by[1] * step });
  };

  // A press outside: the press goes on to its target; the owner decides what closes.
  useEffect(() => {
    const onPointerDown = (event: Event) => {
      const target = event.target as Element | null;
      if (anchor.closest('[data-colab-parked]') || !target || box.current?.contains(target) || anchor.contains(target))
        return;
      latestClose.current('outside', target);
    };
    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('colab-frame-press', onPointerDown, true);
    const manager =
      doc.defaultView?.frameElement?.id === 'storybook-preview-iframe' ? doc.defaultView.parent.document : null;
    manager?.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('colab-frame-press', onPointerDown, true);
      manager?.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [doc, anchor]);

  return createPortal(
    <Positioner
      ref={box}
      role="dialog"
      aria-label={ariaLabel}
      data-colab-popover=""
      {...dragHandlers}
      onKeyDown={(event) => {
        onGripKey(event);
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        // Handled here: the page's Escape (leave comment mode) checks defaultPrevented.
        event.preventDefault();
        event.stopPropagation();
        latestClose.current('escape');
        anchor.focus({ preventScroll: true });
      }}
    >
      {discussion ? (
        children
      ) : (
        <Popover hasChrome padding={0}>
          {children}
        </Popover>
      )}
    </Positioner>,
    anchor.closest('[data-colab-kept]') ?? doc.body,
  );
}
