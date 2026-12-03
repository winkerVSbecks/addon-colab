/**
 * Whether an element is near enough to the viewport to have its story loaded. Two observers, as on
 * Storybook 11's review page: one turns it on when the element comes within MOUNT_MARGIN of the
 * viewport, a wider one turns it off when it goes further than EVICT_MARGIN, so a frame scrolled a
 * little way off does not reload when it comes back.
 */
import { type RefObject, useEffect, useState } from 'react';

const MOUNT_MARGIN = '50%';
const EVICT_MARGIN = '150%';

/**
 * The nearest ancestor that scrolls, or one marked `data-story-frame-root` (an area that pans and
 * zooms rather than scrolls: the canvas view), or null for the document's viewport.
 */
function scrollRoot(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.hasAttribute('data-story-frame-root')) return node;
    const { overflowX, overflowY } = getComputedStyle(node);
    const scrolls = (value: string) => value === 'auto' || value === 'scroll';
    if ((scrolls(overflowY) || scrolls(overflowX)) && node.clientHeight > 0) return node;
  }
  return null;
}

export function useNearViewport(ref: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const root = scrollRoot(element);
    const mount = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), {
      root,
      rootMargin: MOUNT_MARGIN,
    });
    const evict = new IntersectionObserver(([entry]) => entry && !entry.isIntersecting && setNear(false), {
      root,
      rootMargin: EVICT_MARGIN,
    });
    mount.observe(element);
    evict.observe(element);
    return () => {
      mount.disconnect();
      evict.disconnect();
    };
  }, [ref]);

  return near;
}
