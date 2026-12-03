/**
 * The width handle on the right edge of a story in the canvas view. It sets the story's per-story
 * viewport, the same data the frame header's viewport menu writes (and `set_story_viewport` for an
 * agent): nothing canvas-specific is stored.
 *
 * - Drag: the story re-lays out at the new width as it moves (the frame's width changes; its URL does
 *   not, so it does not reload), with the width in px shown beside the handle. The width snaps to a
 *   viewport's width (the project's list, as in the viewport menu) when within `SNAP_DISTANCE` screen
 *   px of it, at any zoom, and the label names it. Alt turns snapping off. A drag of 100 screen px at
 *   50% zoom is 200 px of width. On release: the snapped viewport by name, else the custom width,
 *   saved once. Escape cancels.
 * - Keyboard (a focusable `slider`): ←/↓ and →/↑ change the width by 10 px (50 px with Shift), Page
 *   Down and Page Up jump to the next smaller or larger viewport. Saved once the keys stop.
 */
import React, { useEffect, useRef, useState } from 'react';

import { styled } from 'storybook/theming/emotion';

import { MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH, type ViewportChoice } from '../../collection-file';
import type { ViewportOption } from '../../viewports';
import { type SnappedWidth, clampWidth, nextViewportWidth, snapWidth, widthStepFor } from './canvas-geometry';

/** Width keys are saved this long after the last one, so a run of presses reloads the story once. */
const KEY_SAVE_DELAY_MS = 600;
/** The handle's hit area, in screen px at any zoom. */
const HANDLE = 12;

interface WidthHandleProps {
  /** The story's width now (its viewport's, or the view default). */
  width: number;
  options: readonly ViewportOption[];
  title: string;
  /** The canvas zoom when a drag starts. */
  zoom: () => number;
  /** The width to show while dragging or stepping, or null when done. */
  onPreview: (width: number | null) => void;
  /** Saves the story's per-story viewport. */
  onCommit: (choice: ViewportChoice) => void;
  /** A drag is in progress (live stories let the pointer through). */
  onDragging: (dragging: boolean) => void;
}

const Hit = styled.div(({ theme }) => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: `calc(${-HANDLE / 2}px * var(--colab-unzoom, 1))`,
  width: `calc(${HANDLE}px * var(--colab-unzoom, 1))`,
  zIndex: 2,
  cursor: 'ew-resize',
  touchAction: 'none',
  outline: 'none',
  // A short bar in the middle of the edge shows where to grab.
  '&::after': {
    content: '""',
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: `calc(4px * var(--colab-unzoom, 1))`,
    height: `calc(32px * var(--colab-unzoom, 1))`,
    transform: 'translate(-50%, -50%)',
    borderRadius: `calc(2px * var(--colab-unzoom, 1))`,
    background: theme.color.mediumdark,
    opacity: 0,
    transition: 'opacity 120ms',
  },
  '[data-colab-item]:hover > &::after, &[data-active]::after': { opacity: 1 },
  '&:focus-visible::after, &[data-active]::after': { background: theme.color.secondary, opacity: 1 },
  '&:focus-visible': {
    boxShadow: `inset 0 0 0 calc(2px * var(--colab-unzoom, 1)) ${theme.color.secondary}`,
    borderRadius: `calc(3px * var(--colab-unzoom, 1))`,
  },
}));

const Label = styled.div(({ theme }) => ({
  position: 'absolute',
  top: '50%',
  left: '100%',
  transform: 'translate(0, -50%) scale(var(--colab-unzoom, 1))',
  transformOrigin: 'left center',
  marginLeft: 4,
  padding: '4px 8px',
  borderRadius: theme.appBorderRadius,
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  fontSize: theme.typography.size.s1,
  fontWeight: theme.typography.weight.bold,
  fontVariantNumeric: 'tabular-nums',
  color: theme.color.lightest,
  background: theme.color.secondary,
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.2)',
  '& span': { fontWeight: theme.typography.weight.regular, marginLeft: 6 },
}));

function choiceFor(value: SnappedWidth): ViewportChoice {
  return value.option ? { name: value.option.key } : { width: value.width };
}

function spoken(value: SnappedWidth): string {
  return value.option ? `${value.width} pixels, ${value.option.name}` : `${value.width} pixels`;
}

export function WidthHandle({ width, options, title, zoom, onPreview, onCommit, onDragging }: WidthHandleProps) {
  const [active, setActive] = useState<SnappedWidth | null>(null);
  const keyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingKey = useRef<SnappedWidth | null>(null);
  const latest = useRef({ onCommit, onPreview });
  latest.current = { onCommit, onPreview };

  const show = (value: SnappedWidth | null) => {
    setActive(value);
    latest.current.onPreview(value ? value.width : null);
  };

  const flushKeys = () => {
    clearTimeout(keyTimer.current);
    const value = pendingKey.current;
    pendingKey.current = null;
    if (!value) return;
    latest.current.onCommit(choiceFor(value));
    show(null);
  };
  useEffect(() => () => clearTimeout(keyTimer.current), []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    flushKeys();
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    element.focus({ preventScroll: true });
    const scale = zoom();
    const startX = event.clientX;
    let current: SnappedWidth = { width };
    let moved = false;
    onDragging(true);
    const update = (clientX: number, free: boolean) => {
      current = snapWidth(width + (clientX - startX) / scale, { zoom: scale, options, free });
      show(current);
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      moved = true;
      update(move.clientX, move.altKey);
    };
    const finish = (commit: boolean) => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('keydown', onKey, true);
      onDragging(false);
      if (commit && moved && (current.option || current.width !== width)) latest.current.onCommit(choiceFor(current));
      show(null);
    };
    const onUp = (up: PointerEvent) => up.pointerId === event.pointerId && finish(true);
    const onCancel = (cancel: PointerEvent) => cancel.pointerId === event.pointerId && finish(false);
    const onKey = (key: KeyboardEvent) => {
      if (key.key === 'Escape') {
        key.preventDefault();
        key.stopPropagation();
        finish(false);
      }
    };
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onCancel);
    document.addEventListener('keydown', onKey, true);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const base = pendingKey.current?.width ?? width;
    let next: SnappedWidth | undefined;
    const step = widthStepFor(event.key, event.shiftKey);
    if (step !== undefined) {
      next = { width: clampWidth(base + step) };
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      const option = nextViewportWidth(base, event.key === 'PageUp' ? 1 : -1, options);
      if (option) next = { width: option.width, option };
      else {
        event.preventDefault();
        return;
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      flushKeys();
      return;
    }
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    pendingKey.current = next;
    show(next);
    clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(flushKeys, KEY_SAVE_DELAY_MS);
  };

  const shown = active ?? { width };
  return (
    <Hit
      role="slider"
      tabIndex={0}
      aria-label={`Width of ${title}`}
      aria-orientation="horizontal"
      aria-valuemin={MIN_VIEWPORT_WIDTH}
      aria-valuemax={MAX_VIEWPORT_WIDTH}
      aria-valuenow={shown.width}
      aria-valuetext={spoken(shown)}
      aria-keyshortcuts="ArrowLeft ArrowRight PageUp PageDown"
      title="Drag to set this story's width (Alt: no snapping). Arrow keys: 10px, Shift: 50px, Page Up/Down: next viewport"
      data-colab-width-handle=""
      data-active={active ? '' : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onBlur={flushKeys}
    >
      {active && (
        <Label data-colab-width-label="" aria-hidden>
          {active.width} px{active.option && <span>{active.option.name}</span>}
        </Label>
      )}
    </Hit>
  );
}
