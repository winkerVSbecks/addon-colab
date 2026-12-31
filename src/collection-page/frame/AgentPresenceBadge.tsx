/**
 * The agent at a story: an icon with what it is doing beside it, on the element it is changing, or at the
 * frame's top left corner, above the title bar so the title stays readable. It stays in the part of the frame
 * that is on screen (`agent-place.ts`). A ring turns while it works; a check replaces it when it is done. It
 * keeps its size on screen when the canvas is zoomed out and never takes the pointer. It keeps clear of pins
 * and open threads, without its label where only the icon fits.
 *
 * The element is the one the agent named, else the one the last hot update changed (`story-change.ts`).
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { CheckIcon } from '@storybook/icons';
import { keyframes, styled } from 'storybook/theming/emotion';

import type { AgentPresence } from '../../agent-presence';
import { useFrameThrottle, useStoryChanges } from '../comments/FrameComments';
import { queryUnique } from '../comments/element-target';
import { CANVAS_MOVED_EVENT, type Rect, clipPinPoint, storyRectToLayer } from '../comments/frame-geometry';
import { measureFrame, rectOf, storyClipRect, storyDocument, storyRendered, storyRoot } from '../comments/story-dom';
import { type AgentPlace, type Direction, placeAgent } from './agent-place';
import { lastStoryChange } from './story-change';
import { SparkleIcon } from '../comments/SparkleIcon';

const SIZE = 28;

const turn = keyframes({ to: { transform: 'rotate(360deg)' } });

const Badge = styled.div(({ theme }) => ({
  position: 'absolute',
  left: -SIZE / 2,
  bottom: '100%',
  // Room for the ring, so it clears the title at any zoom.
  paddingBottom: 6,
  zIndex: 3,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  pointerEvents: 'none',
  transform: 'scale(clamp(1, var(--colab-unzoom, 1), 4))',
  transformOrigin: `${SIZE / 2}px 100%`,
  fontFamily: theme.typography.fonts.base,
  // Still laid out, so there is a size to tell when it fits again.
  '&[data-compact] > span:last-child': { visibility: 'hidden' },
}));

const Avatar = styled.span(({ theme }) => ({
  position: 'relative',
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  width: SIZE,
  height: SIZE,
  border: `3px solid ${theme.background.content}`,
  borderRadius: '50%',
  background: 'linear-gradient(135deg, #b05cc8, #4a48e0 55%, #2f8fff)',
  color: '#ffffff',
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.25)',
  '[data-state="working"] > &::after': {
    content: '""',
    position: 'absolute',
    inset: -5,
    border: `2px solid ${theme.color.secondary}`,
    borderBottomColor: 'transparent',
    borderRadius: '50%',
    animation: `${turn} 1.2s linear infinite`,
  },
  '@media (prefers-reduced-motion: reduce)': { '[data-state="working"] > &::after': { animation: 'none' } },
}));

const Check = styled.span(({ theme }) => ({
  position: 'absolute',
  right: -6,
  bottom: -5,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  width: 15,
  height: 15,
  border: `1.5px solid ${theme.background.content}`,
  borderRadius: '50%',
  background: '#1a8a34',
  color: '#ffffff',
}));

const Label = styled.span(({ theme }) => ({
  maxWidth: 240,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  padding: '2px 8px',
  borderRadius: 12,
  background: theme.background.content,
  color: theme.color.defaultText,
  fontSize: theme.typography.size.s1,
  lineHeight: '18px',
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.25)',
  '[data-toward="up"] > &::after': { content: '" ↑"' },
  '[data-toward="down"] > &::after': { content: '" ↓"' },
  '[data-toward="left"] > &::after': { content: '" ←"' },
  '[data-toward="right"] > &::after': { content: '" →"' },
}));

const DIRECTIONS: Record<Direction, string> = {
  up: 'further up',
  down: 'further down',
  left: 'further left',
  right: 'further right',
};

/** An update can render before the message that the agent made it arrives. */
const CHANGE_LEAD = 5_000;

/** The element's box on the page, or undefined when there is no one element to be on. */
function elementRect(iframe: HTMLIFrameElement | null, selector: string | undefined, since: number): Rect | undefined {
  const doc = storyDocument(iframe);
  const root = doc && storyRendered(doc) && storyRoot(doc);
  if (!iframe || !root) return undefined;
  const change = lastStoryChange(iframe);
  for (const candidate of [selector, change && change.at >= since - CHANGE_LEAD ? change.selector : undefined]) {
    const element = candidate && queryUnique(root, candidate);
    if (!element) continue;
    const { iframeRect, scale } = measureFrame(iframe, iframe);
    const onPage = (rect: Rect) => storyRectToLayer(rect, iframeRect, { left: 0, top: 0 }, scale);
    const rect = onPage(rectOf(element));
    // Not drawn (`display: none`).
    if (!rect.width || !rect.height) continue;
    const clip = storyClipRect(element);
    const middle = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const { point, hidden } = clipPinPoint(middle, clip && onPage(clip));
    // Scrolled out of a box inside the story: the nearest point on that box's edge.
    return hidden ? { left: point.x, top: point.y, width: 0, height: 0 } : rect;
  }
  return undefined;
}

const PINS = '[data-colab-pin], [data-colab-draft-pin]';
/** The bar at the bottom of the canvas, over the stories. */
const CONTROLS = '[data-colab-canvas-controls]';
/** Where open threads and the new-comment box are drawn (`NonModalPopover`). */
const popoverHost = (canvas: Element) => canvas.closest('[data-colab-kept]') ?? canvas.ownerDocument.body;
const obstaclesOn = (canvas: Element) =>
  [
    ...canvas.querySelectorAll(`${PINS}, ${CONTROLS}`),
    ...popoverHost(canvas).querySelectorAll('[data-colab-popover]:not([data-hidden])'),
  ]
    .map(rectOf)
    // Not drawn: the bar while Storybook's controls are hidden.
    .filter((rect) => rect.width > 0);

/** Calls `onChange` when a pin or an open thread comes, goes, moves or changes size. */
function watchObstacles(item: Element, canvas: Element, onChange: () => void) {
  const pins = new MutationObserver(onChange);
  // Any story's pins as they come and go, and this story's as they move.
  pins.observe(canvas, { subtree: true, childList: true });
  const layer = item.querySelector('[data-colab-comment-layer]');
  if (layer) pins.observe(layer, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });

  const host = popoverHost(canvas);
  const sizes = new ResizeObserver(onChange);
  const moves = new MutationObserver(onChange);
  const follow = () => {
    sizes.disconnect();
    moves.disconnect();
    for (const popover of host.querySelectorAll('[data-colab-popover]')) {
      sizes.observe(popover);
      moves.observe(popover, { attributes: true, attributeFilter: ['style', 'data-hidden'] });
    }
  };
  follow();
  const popovers = new MutationObserver(() => {
    follow();
    onChange();
  });
  popovers.observe(host, { childList: true });
  return () => [pins, sizes, moves, popovers].forEach((observer) => observer.disconnect());
}

/** Keeps the badge in its place on the canvas, and says what it is on. */
function useAgentPlace(badge: HTMLElement | null, iframe: HTMLIFrameElement | null, selector: string | undefined) {
  const [shown, setShown] = useState<Pick<AgentPlace, 'on' | 'toward' | 'compact'>>({ on: 'frame' });
  const latest = useRef(shown);
  const since = useRef(Date.now());
  const place = useCallback(() => {
    const item = badge?.offsetParent as HTMLElement | null | undefined;
    const canvas = item?.closest('[data-colab-canvas]');
    if (!badge || !item || !canvas) return;
    const frame = rectOf(item);
    if (!frame.width) return;
    const { width, height } = rectOf(badge);
    const next = placeAgent({
      view: rectOf(canvas),
      frame,
      body: iframe ? rectOf(iframe) : frame,
      target: elementRect(iframe, selector, since.current),
      size: { width, height },
      icon: (SIZE * height) / badge.offsetHeight,
      obstacles: obstaclesOn(canvas),
    });
    // From where the stylesheet puts it, in the canvas's own pixels.
    const zoom = frame.width / item.offsetWidth;
    badge.style.translate = `${(next.x - frame.left) / zoom}px ${(next.y - frame.top) / zoom}px`;
    const { on, toward, compact } = next;
    const now = latest.current;
    if (now.on === on && now.toward === toward && now.compact === compact) return;
    // Set only on a change, and not from an updater: this runs after every render, and while React holds an earlier
    // update back, an updater would make a new object each time and never settle.
    latest.current = { on, toward, compact };
    setShown(latest.current);
  }, [badge, iframe, selector]);
  const placeSoon = useFrameThrottle(place);

  useLayoutEffect(place);
  useStoryChanges(iframe, badge, placeSoon);
  useEffect(() => {
    const item = badge?.offsetParent;
    const canvas = item?.closest('[data-colab-canvas]');
    if (!item || !canvas) return;
    // In the same frame as the canvas, or the badge would shake while it is held at an edge.
    canvas.addEventListener(CANVAS_MOVED_EVENT, place);
    const sizes = new ResizeObserver(place);
    sizes.observe(canvas);
    sizes.observe(item);
    const unwatch = watchObstacles(item, canvas, placeSoon);
    return () => {
      unwatch();
      canvas.removeEventListener(CANVAS_MOVED_EVENT, place);
      sizes.disconnect();
    };
  }, [badge, place, placeSoon]);
  return shown;
}

/** Tells the item which iframe its frame shows; the badge is drawn outside the frame, which clips. */
export function StoryIframe({
  iframe,
  onChange,
}: {
  iframe: HTMLIFrameElement | null;
  onChange: (iframe: HTMLIFrameElement | null) => void;
}) {
  useLayoutEffect(() => {
    onChange(iframe);
    return () => onChange(null);
  }, [iframe, onChange]);
  return null;
}

interface AgentPresenceBadgeProps extends Pick<AgentPresence, 'state' | 'label' | 'selector'> {
  /** The story's iframe once it has rendered. */
  iframe?: HTMLIFrameElement | null;
}

export function AgentPresenceBadge({ state, label, selector, iframe = null }: AgentPresenceBadgeProps) {
  const [badge, setBadge] = useState<HTMLElement | null>(null);
  const { on, toward, compact } = useAgentPlace(badge, iframe, selector);
  return (
    <Badge
      ref={setBadge}
      data-colab-agent-presence=""
      data-state={state}
      data-on={on}
      data-toward={toward}
      data-compact={compact ? '' : undefined}
      role="img"
      aria-label={`Agent: ${label}${toward ? `, ${DIRECTIONS[toward]}` : ''}`}
    >
      <Avatar>
        <SparkleIcon />
        {state === 'done' && (
          <Check>
            <CheckIcon size={8} />
          </Check>
        )}
      </Avatar>
      <Label>{label}</Label>
    </Badge>
  );
}
