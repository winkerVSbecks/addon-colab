/**
 * Cmd/Ctrl+wheel inside a story's iframe, handed to the page around it.
 *
 * A live story takes the pointer, so its iframe gets the wheel, and the page around it (e.g. the
 * canvas, which zooms on Cmd/Ctrl+wheel and on a trackpad pinch, which arrives as Ctrl+wheel) never
 * sees it. The story's document is same-origin, so a listener there re-dispatches a zoom wheel on the
 * iframe element, at the same point in the page's coordinates. Only when the page used it (prevented
 * its default) is the story's own wheel prevented, so elsewhere the browser's zoom works as before.
 * A plain wheel stays with the story.
 */

/** The parts of an iframe element the mapping reads. */
interface FrameBox {
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  clientLeft: number;
  clientTop: number;
  clientWidth: number;
  clientHeight: number;
}

/**
 * Where a point in the iframe's viewport (`x`, `y`, its document's client px) is in the page around
 * it, through the iframe's border and any scale (a zoomed canvas, a fitted thumbnail).
 */
export function framePointInPage(frame: FrameBox, x: number, y: number): { x: number; y: number } {
  const box = frame.getBoundingClientRect();
  const outerWidth = frame.clientWidth + 2 * frame.clientLeft;
  const outerHeight = frame.clientHeight + 2 * frame.clientTop;
  const scaleX = outerWidth > 0 ? box.width / outerWidth : 1;
  const scaleY = outerHeight > 0 ? box.height / outerHeight : 1;
  return {
    x: box.left + (frame.clientLeft + x) * scaleX,
    y: box.top + (frame.clientTop + y) * scaleY,
  };
}

/** Whether a wheel asks to zoom: Ctrl (and a trackpad pinch) or Cmd held. */
export const isZoomWheel = (event: Pick<WheelEvent, 'ctrlKey' | 'metaKey'>) => event.ctrlKey || event.metaKey;

/**
 * Listens for zoom wheels in `iframe`'s current document and forwards them to the iframe element.
 * Returns the cleanup. Does nothing when the document cannot be reached (cross-origin).
 */
export function forwardZoomWheel(iframe: HTMLIFrameElement): () => void {
  let view: Window | null = null;
  try {
    view = iframe.contentWindow;
    // Reading the document throws when it is cross-origin.
    void view?.document;
  } catch {
    return () => {};
  }
  const outer = iframe.ownerDocument.defaultView;
  if (!view || !outer) return () => {};

  const onWheel = (event: WheelEvent) => {
    if (!isZoomWheel(event) || event.defaultPrevented) return;
    const at = framePointInPage(iframe, event.clientX, event.clientY);
    const forwarded = new outer.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: at.x,
      clientY: at.y,
      screenX: event.screenX,
      screenY: event.screenY,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      deltaZ: event.deltaZ,
      deltaMode: event.deltaMode,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    });
    if (!iframe.dispatchEvent(forwarded)) event.preventDefault();
  };
  // Capturing on the window, so a story that stops the wheel's propagation still zooms the page.
  view.addEventListener('wheel', onWheel, { capture: true, passive: false });
  const target = view;
  return () => target.removeEventListener('wheel', onWheel, { capture: true });
}
