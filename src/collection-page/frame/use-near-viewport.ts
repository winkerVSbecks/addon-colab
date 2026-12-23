/**
 * Whether an element is near enough to the viewport to have its story loaded. Two observers, as on
 * Storybook 11's review page: one turns it on when the element comes within MOUNT_MARGIN of the
 * viewport, a wider one turns it off when it goes further than EVICT_MARGIN, so a frame scrolled a
 * little way off does not reload when it comes back.
 *
 * A canvas pans far faster than a page scrolls, so it has two more, in canvas viewports: stories
 * within LOOKAHEAD_MARGIN may load before they are seen, and loaded ones may stay (`paused-return.ts`
 * bounds how many) until they are further than RETURN_MARGIN.
 */
import { type RefObject, useEffect, useState } from 'react';

const MOUNT_MARGIN = '50%';
const EVICT_MARGIN = '150%';
const LOOKAHEAD_MARGIN = '100%';
const RETURN_MARGIN = '300%';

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

// Storybook briefly sets the whole preview to zero size before the
// collection parks. That observation says nothing about a frame's position.
// The next measurable intersection still evicts frames moved off canvas.
export function shouldEvict(
  entry: Pick<IntersectionObserverEntry, 'isIntersecting' | 'rootBounds'> | undefined,
  canvas: boolean,
) {
  if (!entry || entry.isIntersecting) return false;
  const bounds = entry.rootBounds;
  return !(canvas && bounds && bounds.width === 0 && bounds.height === 0);
}

export function useNearViewport(ref: RefObject<Element | null>, disabled = false) {
  const [visible, setVisible] = useState(false);
  const [near, setNear] = useState(false);
  const [ahead, setAhead] = useState(false);
  const [returnable, setReturnable] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (disabled || !element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      setNear(true);
      return;
    }
    const root = scrollRoot(element);
    // Focused tours use the ordinary viewport observers with a tighter
    // spatial buffer. Leases, not proximity to unrelated frames, warm the route.
    // A page busy starting a story can deliver several changes at once; only the last one is current.
    let observers: IntersectionObserver[] = [];
    const stop = () => observers.forEach((observer) => observer.disconnect());
    const observe = () => {
      stop();
      const focused = root?.hasAttribute('data-colab-tour-mode');
      const mount = new IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1);
          const shown =
            !!entry?.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
          setVisible(shown);
          if (shown) setNear(true);
        },
        {
          root,
          rootMargin: root?.hasAttribute('data-story-frame-root') ? '0px' : MOUNT_MARGIN,
          threshold: [0, 0.000001],
        },
      );
      const canvas = !!root?.hasAttribute('data-story-frame-root');
      const evict = new IntersectionObserver((entries) => shouldEvict(entries.at(-1), canvas) && setNear(false), {
        root,
        rootMargin: focused ? '5%' : EVICT_MARGIN,
      });
      observers = [mount, evict];
      // A tour warms its own route; see above.
      if (canvas && !focused) {
        observers.push(
          new IntersectionObserver(
            (entries) => {
              const entry = entries.at(-1);
              setAhead(!!entry?.isIntersecting);
              if (entry?.isIntersecting) setNear(true);
            },
            { root, rootMargin: LOOKAHEAD_MARGIN },
          ),
          new IntersectionObserver(
            (entries) => {
              const entry = entries.at(-1);
              if (entry?.isIntersecting) setReturnable(true);
              else if (shouldEvict(entry, canvas)) setReturnable(false);
            },
            { root, rootMargin: RETURN_MARGIN },
          ),
        );
      } else {
        setAhead(false);
        setReturnable(false);
      }
      for (const observer of observers) observer.observe(element);
    };
    observe();
    root?.addEventListener('colab-tour-mode', observe);
    return () => {
      root?.removeEventListener('colab-tour-mode', observe);
      stop();
    };
  }, [ref, disabled]);

  return { near, visible, ahead, returnable };
}
