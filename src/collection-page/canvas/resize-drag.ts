/**
 * The pointer side of a resize handle's drag, shared by the width, height and corner handles: the
 * pointer is captured on the handle, each move reports how far it has gone from the press (in client
 * px) and whether Alt is held (also when Alt is pressed or released mid-drag, once it has moved).
 * Release ends it with `commit`; Escape or a cancelled pointer ends it without.
 */
import type React from 'react';

export interface ResizeDragState {
  /** Client px moved since the press. */
  dx: number;
  dy: number;
  /** Alt held: no snapping. */
  altKey: boolean;
}

export function startResizeDrag(
  event: React.PointerEvent<HTMLElement>,
  {
    onUpdate,
    onEnd,
  }: {
    /** The pointer moved, or Alt changed after it had. */
    onUpdate: (state: ResizeDragState) => void;
    /** The drag ended: `commit` on release after a move, false on Escape, a cancel, or no move. */
    onEnd: (commit: boolean) => void;
  },
) {
  event.preventDefault();
  event.stopPropagation();
  const element = event.currentTarget;
  element.setPointerCapture(event.pointerId);
  element.focus({ preventScroll: true });
  const start = { x: event.clientX, y: event.clientY };
  let last = { clientX: event.clientX, clientY: event.clientY, altKey: event.altKey };
  let moved = false;
  const update = () => onUpdate({ dx: last.clientX - start.x, dy: last.clientY - start.y, altKey: last.altKey });
  const onMove = (move: PointerEvent) => {
    if (move.pointerId !== event.pointerId) return;
    moved = true;
    last = { clientX: move.clientX, clientY: move.clientY, altKey: move.altKey };
    update();
  };
  const finish = (commit: boolean) => {
    element.removeEventListener('pointermove', onMove);
    element.removeEventListener('pointerup', onUp);
    element.removeEventListener('pointercancel', onCancel);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('keyup', onKey, true);
    onEnd(commit && moved);
  };
  const onUp = (up: PointerEvent) => up.pointerId === event.pointerId && finish(true);
  const onCancel = (cancel: PointerEvent) => cancel.pointerId === event.pointerId && finish(false);
  const onKey = (key: KeyboardEvent) => {
    if (key.type === 'keydown' && key.key === 'Escape') {
      key.preventDefault();
      key.stopPropagation();
      finish(false);
    } else if (key.key === 'Alt' && key.altKey !== last.altKey) {
      last = { ...last, altKey: key.altKey };
      if (moved) update();
    }
  };
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onCancel);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keyup', onKey, true);
}
