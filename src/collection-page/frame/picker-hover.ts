import { useLayoutEffect, useState, type RefObject } from 'react';

import { CANVAS_MOVED_EVENT } from '../comments/frame-geometry';
import { currentPhoto } from './atlas';

/** Ask the existing queue for a frozen document only after the pointer settles on a still. */
export function usePickerHover(ref: RefObject<HTMLElement>, enabled: boolean, key: string) {
  const [hovered, setHovered] = useState(false);
  useLayoutEffect(() => {
    const body = enabled && ref.current?.querySelector<HTMLElement>('[data-status]');
    const canvas = body && body.closest('[data-colab-canvas]');
    if (!body || !canvas) return;
    let timer: number | undefined;
    const cancel = () => {
      window.clearTimeout(timer);
      canvas.removeEventListener(CANVAS_MOVED_EVENT, cancel);
    };
    const release = () => {
      cancel();
      setHovered(false);
    };
    const leave = () => {
      // Cancel pending work immediately. Reuse an already loaded document
      // when the pointer briefly crosses the frame edge.
      if (!body.querySelector('iframe[data-story-frame-open]')) return release();
      cancel();
      timer = window.setTimeout(release, 150);
    };
    const move = (event: PointerEvent) => {
      cancel();
      if (event.buttons || event.pointerType === 'touch' || !currentPhoto(body)) return;
      canvas.addEventListener(CANVAS_MOVED_EVENT, cancel);
      timer = window.setTimeout(() => {
        cancel();
        if (!body.matches(':hover') || !currentPhoto(body)) return;
        if (
          canvas.matches('[data-panning],[data-interacting],[data-selecting],[data-space],[data-colab-camera-moving]')
        )
          return;
        setHovered(true);
      }, 200);
    };
    body.addEventListener('pointerenter', cancel);
    body.addEventListener('pointermove', move);
    body.addEventListener('pointerdown', cancel);
    body.addEventListener('pointerleave', leave);
    return () => {
      release();
      body.removeEventListener('pointerenter', cancel);
      body.removeEventListener('pointermove', move);
      body.removeEventListener('pointerdown', cancel);
      body.removeEventListener('pointerleave', leave);
    };
  }, [enabled, key, ref]);
  return enabled && hovered;
}
