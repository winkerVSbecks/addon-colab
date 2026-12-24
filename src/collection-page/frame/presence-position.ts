import type { AgentPresence } from '../../agent-presence';
import { accessibleName } from '../comments/element-target';
import { anchorCandidates, eligibleAnchor, HEADINGS, matchesAnchor } from '../../guidance/anchor-match';
import { CANVAS_MOVED_EVENT, frameScale, intersectRects, type Rect } from '../comments/frame-geometry';
import { measureFrame, rectOf, storyDocument, storyRendered, storyRoot, visibleLayerRect } from '../comments/story-dom';

export const AVATAR_SIZE = 28;
export const LABEL_WIDTH = 240;
const sections = 'section,article,[role="region"][aria-label],[role="region"][aria-labelledby]';
const visible = (r: Rect) => r.width > 0 && r.height > 0;

function targetBox(
  el: HTMLElement,
  iframe: HTMLIFrameElement,
  layer: HTMLElement,
  viewport: Rect,
  sectionsFor: WeakMap<HTMLElement, HTMLElement | null>,
) {
  const measure = measureFrame(iframe, layer);
  const box = (element: HTMLElement) => {
    const r = visibleLayerRect(element, measure, layer);
    const { layerRect, layerScale: scale } = measure;
    return intersectRects(viewport, {
      left: layerRect.left + r.left * scale,
      top: layerRect.top + r.top * scale,
      width: r.width * scale,
      height: r.height * scale,
    });
  };
  const bounds = box(el);
  if (!visible(bounds)) return;
  const intrinsic = rectOf(el);
  if (intrinsic.width >= 12 && intrinsic.height >= 12)
    return bounds.width >= 4 && bounds.height >= 4 ? { bounds, section: false } : undefined;

  // Only promote an intrinsically small target, never one reduced by clipping or canvas zoom.
  if (!sectionsFor.has(el)) {
    const root = storyRoot(el.ownerDocument);
    const group = el.parentElement?.closest<HTMLElement>(sections);
    sectionsFor.set(
      el,
      group &&
        group !== root &&
        root?.contains(group) &&
        !group.querySelector(sections) &&
        group.querySelectorAll(HEADINGS).length <= 1
        ? group
        : null,
    );
  }
  const section = sectionsFor.get(el);
  if (!section || !eligibleAnchor(section) || (section.getAttribute('role') === 'region' && !accessibleName(section)))
    return;
  const rect = rectOf(section);
  if (rect.height > 480 || rect.height > measure.viewport.height * 0.8 || rect.height < 28 || rect.width < 28) return;
  const area = box(section);
  const overlap = intersectRects(area, bounds);
  return visible(area) && overlap.width >= bounds.width - 0.01 && overlap.height >= bounds.height - 0.01
    ? { bounds: area, section: true }
    : undefined;
}

function changesAnchor(record: MutationRecord, kind: 'heading' | 'id', labels: Set<string>) {
  const selector = kind === 'heading' ? HEADINGS : '[id]';
  const element = record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement;
  if (record.attributeName === 'id') return true;
  if (kind === 'heading' && record.attributeName === 'role') return true;
  if (kind === 'heading' && element) {
    if (record.attributeName && !['aria-label', 'aria-labelledby', 'title', 'alt'].includes(record.attributeName))
      return false;
    if (element.closest(HEADINGS)) return true;
    if (record.type !== 'attributes') {
      for (const id of labels) if (element.ownerDocument.getElementById(id)?.contains(element)) return true;
    }
  }
  return [...record.addedNodes, ...record.removedNodes].some((node) => {
    if (node.nodeType !== 1) return false;
    const el = node as Element;
    return (
      el.matches(selector) ||
      !!el.querySelector(selector) ||
      (labels.size > 0 && (labels.has(el.id) || !!el.querySelector('[id]')))
    );
  });
}

/** Measure in page pixels. Only the final offset is relative to the unscaled collection item. */
export function positionPresence(
  badge: HTMLElement,
  iframe: HTMLIFrameElement | null,
  { storyId, anchor }: Pick<AgentPresence, 'storyId' | 'anchor'>,
) {
  const item = badge.closest<HTMLElement>('[data-colab-item]');
  const canvas = item?.closest<HTMLElement>('[data-colab-canvas]');
  const layer = item?.querySelector<HTMLElement>('[data-colab-comment-layer]');
  if (!canvas || !item || !layer) return;
  let tick = 0;
  let disposed = false;
  let current: Document | null = null;
  let matches: HTMLElement[] | undefined;
  let sectionsFor = new WeakMap<HTMLElement, HTMLElement | null>();
  const labels = new Set<string>();
  const complexHeadings = new Set<HTMLElement>();
  const dirty = new Set<HTMLElement>();
  const schedule = () => {
    if (!disposed) tick ||= requestAnimationFrame(place);
  };
  const mutations = new MutationObserver((records) => {
    if (
      records.some(
        (r) => r.type === 'childList' || ['role', 'aria-label', 'aria-labelledby'].includes(r.attributeName ?? ''),
      )
    )
      sectionsFor = new WeakMap();
    if (anchor && records.some((record) => changesAnchor(record, anchor[0], labels))) matches = undefined;
    // CSS can swap the readable text of a heading even if its size never changes.
    // Recheck cached names with child boxes without searching the story again.
    else if (matches && complexHeadings.size) {
      for (const { target, attributeName } of records) {
        // Sibling selectors and stylesheet replacements can affect a different subtree.
        const globalChange =
          !attributeName || !['style', 'transform', 'd', 'stroke-dashoffset'].includes(attributeName);
        for (const el of complexHeadings) if (globalChange || target.contains(el) || el.contains(target)) dirty.add(el);
      }
    }
    schedule();
  });
  const sizes = new ResizeObserver(schedule);
  const storySizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const el = target as HTMLElement;
      if (complexHeadings.has(el)) dirty.add(el);
    }
    schedule();
  });
  const invalidate = () => {
    complexHeadings.forEach((el) => dirty.add(el));
    schedule();
  };
  // Native controls, focus and hover can swap displayed heading text through CSS alone.
  const layoutEvents = [
    'load',
    'input',
    'change',
    'focusin',
    'focusout',
    'pointerover',
    'pointerout',
    'transitionend',
    'transitioncancel',
    'animationend',
    'animationcancel',
  ];
  function watch(doc: Document | null) {
    if (doc === current) return;
    current?.defaultView?.removeEventListener('resize', invalidate);
    current?.removeEventListener('scroll', schedule, true);
    for (const event of layoutEvents) current?.removeEventListener(event, invalidate, true);
    mutations.disconnect();
    storySizes.disconnect();
    matches = undefined;
    sectionsFor = new WeakMap();
    complexHeadings.clear();
    dirty.clear();
    current = doc;
    if (!doc) return;
    doc.defaultView?.addEventListener('resize', invalidate);
    doc.addEventListener('scroll', schedule, true);
    for (const event of layoutEvents) doc.addEventListener(event, invalidate, true);
    mutations.observe(doc, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    storySizes.observe(doc.documentElement);
  }

  const place = () => {
    tick = 0;
    if (disposed) return;
    const frame = item.getBoundingClientRect();
    const view = canvas.getBoundingClientRect();
    const area = intersectRects(layer.getBoundingClientRect(), view);
    const show = visible(intersectRects(frame, view)) && !item.closest('[inert],[data-colab-parked]');
    const doc =
      show &&
      visible(area) &&
      anchor &&
      iframe?.isConnected &&
      !iframe.hasAttribute('data-story-frame-retained') &&
      !(
        canvas.hasAttribute('data-colab-camera-moving') &&
        iframe.closest('[data-colab-auto-live]') &&
        !iframe.closest('[data-colab-motion-protected]') &&
        item.ownerDocument.activeElement !== iframe
      ) &&
      iframe.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        ? storyDocument(iframe)
        : null;
    watch(doc && doc.URL === iframe?.src && new URL(doc.URL).searchParams.get('id') === storyId ? doc : null);
    let target: ReturnType<typeof targetBox>;
    if (current && iframe && anchor && storyRendered(current)) {
      if (!matches) {
        labels.clear();
        complexHeadings.clear();
        dirty.clear();
        matches = anchorCandidates(current, anchor).filter((el) => {
          if (anchor[0] === 'heading') {
            if (el.firstElementChild) complexHeadings.add(el);
            el.getAttribute('aria-labelledby')
              ?.split(/\s+/)
              .forEach((id) => labels.add(id));
          }
          return matchesAnchor(el, anchor);
        });
        storySizes.disconnect();
        storySizes.observe(current.documentElement);
        matches.forEach((el) => storySizes.observe(el));
        complexHeadings.forEach((el) => storySizes.observe(el));
      }
      if (dirty.size) {
        matches = matches.filter((el) => !dirty.has(el));
        for (const el of dirty) if (matchesAnchor(el, anchor)) matches.push(el);
        dirty.clear();
      }
      const eligible = matches.filter(eligibleAnchor);
      if (eligible.length === 1) target = targetBox(eligible[0]!, iframe, layer, area, sectionsFor);
    }

    const zoom = frameScale(frame, item.offsetWidth);
    const size = badge.firstElementChild!.getBoundingClientRect().width;
    const position = show && size ? placement(item, canvas, frame, view, area, size, target?.bounds) : undefined;
    const precise = position?.near && target && anchor;
    const location = precise ? (target?.section ? 'Section containing ' : '') + precise[1] : 'Story frame';
    const kind = precise ? (target?.section ? 'section' : precise[0]) : position?.edge ? 'edge' : 'title';
    if (badge.dataset.placement !== kind) badge.dataset.placement = kind;
    if (badge.getAttribute('aria-description') !== location) badge.setAttribute('aria-description', location);
    badge.toggleAttribute('data-compact', !!position?.compact);
    badge.style.visibility = position ? '' : 'hidden';
    const moved = position && (position.near || position.edge);
    badge.style.left = moved ? (position.x - frame.left) / zoom + 'px' : '';
    badge.style.top = moved ? (position.y - frame.top) / zoom + 'px' : '';
    badge.style.maxWidth = position ? (position.width * AVATAR_SIZE) / size + 'px' : '';
  };

  const pins = new MutationObserver(schedule);
  pins.observe(layer, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-open'] });
  // A neighboring frame can move into a previously clear gutter.
  pins.observe(canvas, {
    subtree: true,
    attributes: true,
    attributeFilter: ['data-colab-camera-moving', 'data-colab-position'],
  });
  if (item.parentElement && item.parentElement !== canvas) pins.observe(item.parentElement, { childList: true });
  const host = canvas.closest('[data-colab-kept]');
  const portals = host ?? item.ownerDocument.body;
  const popovers = new MutationObserver((records) => {
    if (records.some((r) => r.type === 'childList')) trackPopovers();
    schedule();
  });
  const popoverSizes = new ResizeObserver(schedule);
  function trackPopovers() {
    popovers.disconnect();
    popoverSizes.disconnect();
    popovers.observe(portals, { childList: true });
    for (const popover of portals.querySelectorAll('[data-colab-popover]')) {
      popoverSizes.observe(popover);
      popovers.observe(popover, { attributes: true, attributeFilter: ['style', 'data-hidden'] });
    }
  }
  trackPopovers();
  if (host) pins.observe(host, { attributes: true, attributeFilter: ['inert', 'data-colab-parked'] });
  sizes.observe(canvas);
  sizes.observe(item);
  sizes.observe(layer);
  canvas.addEventListener(CANVAS_MOVED_EVENT, schedule);
  iframe?.addEventListener('load', schedule);
  place();
  return () => {
    disposed = true;
    watch(null);
    pins.disconnect();
    popovers.disconnect();
    popoverSizes.disconnect();
    sizes.disconnect();
    canvas.removeEventListener(CANVAS_MOVED_EVENT, schedule);
    iframe?.removeEventListener('load', schedule);
    cancelAnimationFrame(tick);
  };
}

function placement(
  item: HTMLElement,
  canvas: HTMLElement,
  frame: DOMRect,
  view: DOMRect,
  area: Rect,
  size: number,
  target?: Rect,
) {
  const gap = size * 0.3;
  const right = area.left + area.width;
  const bottom = area.top + area.height;
  // Avatar, gap, label and horizontal padding, at the badge's drawn scale.
  const maxWidth = ((AVATAR_SIZE + 6 + LABEL_WIDTH + 16) * size) / AVATAR_SIZE;
  const obstacles = [
    ...item.querySelectorAll('[data-colab-pin],[data-colab-draft-pin]'),
    ...item.ownerDocument.querySelectorAll('[data-colab-popover]:not([data-hidden]),[data-colab-canvas-zoom]'),
  ].map((el) => el.getBoundingClientRect());

  function tryAt(x: number, y: number, kind: 'near' | 'edge' | 'title', limit = right, avoid = true) {
    const inside = kind === 'near';
    if (
      x < (inside ? area.left : view.left) ||
      y < (inside ? area.top : view.top) ||
      y + size > (inside ? bottom : view.bottom) ||
      x + size > limit
    )
      return;
    const fits = (width: number) => {
      const rect = { left: x, top: y, width, height: size };
      return (
        (!avoid || !target || !visible(intersectRects(rect, target))) &&
        !obstacles.some((o) => visible(intersectRects(o, rect)))
      );
    };
    if (!fits(size)) return;
    const width = Math.max(size, Math.min(maxWidth, limit - x - gap));
    const compact =
      kind === 'edge' ? width < maxWidth || x < frame.right || !fits(width) : width < size * 3 || !fits(width);
    return { x, y, near: kind === 'near', edge: kind === 'edge', compact, width };
  }

  if (target) {
    const x = Math.min(Math.max(target.left, area.left + gap), right - size - gap);
    const near =
      tryAt(x, target.top - size - gap, 'near') ??
      tryAt(x, target.top + target.height + gap, 'near') ??
      tryAt(target.left + target.width + gap, target.top, 'near') ??
      tryAt(target.left - size - gap, target.top, 'near');
    if (near) return near;
  }
  // Check whole rectangles, including narrow neighbors between the badge's ends.
  for (const other of canvas.querySelectorAll('[data-colab-item]'))
    if (other !== item) obstacles.push(other.getBoundingClientRect());
  const title = tryAt(frame.left - size / 2, frame.top - size - gap, 'title', view.right);
  if (title) return title;

  // Only a clear exterior gutter gets the full frame label. Keep the avatar
  // outside the story whenever possible, even if the message won't fit.
  const inset = Math.max(0, Math.min(gap, (Math.min(area.height, area.width) - size) / 2));
  const y = area.top + inset;
  for (const top of [y, bottom - size - inset, area.top + (area.height - size) / 2]) {
    const outside =
      tryAt(frame.right + 2 * gap, top, 'edge', view.right) ??
      tryAt(frame.left - size - 2 * gap, top, 'edge', frame.left);
    if (outside) return outside;
  }
  return (
    tryAt(area.left + inset, y, 'edge') ??
    tryAt(area.left + inset, bottom - size - inset, 'edge') ??
    tryAt(right - size - inset, y, 'edge') ??
    tryAt(right - size - inset, bottom - size - inset, 'edge') ??
    // A wrapper can fill the entire viewport. Keep general status even then.
    tryAt(area.left + inset, y, 'edge', right, false) ??
    tryAt(area.left + inset, bottom - size - inset, 'edge', right, false)
  );
}
