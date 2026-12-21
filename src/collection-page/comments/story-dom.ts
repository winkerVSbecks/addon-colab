/**
 * The DOM side of comments inside story frames: reading a frame's nested preview document (same
 * origin), hit testing a page point into it, and measuring an element there in the frame body's
 * layer pixels. The arithmetic is in `frame-geometry.ts`.
 *
 * Frozen frames load with `freeze=finished`, and Storybook then sets `inert` on the story's `<body>`.
 * An inert subtree is left out of hit testing, so `elementFromPoint` would only ever find `<html>`;
 * `elementAtStoryPoint` lifts `inert` for the duration of the call (synchronously, so nothing renders
 * or can be focused in between) and puts it back as it was.
 */
import { pickerScale, storyViewport } from '../frame/picker-scale';
import type { TargetStory } from './element-target';
import { pickTarget } from './element-target';
import {
  type Point,
  type Rect,
  type ScrollBox,
  canScrollBy,
  clipsContent,
  frameScale,
  intersectRects,
  pageToStory,
  storyRectToLayer,
} from './frame-geometry';

/** Where a story iframe and the layer over its body are on the page, and the iframe's drawn scale. */
export interface FrameMeasure {
  iframeRect: Rect;
  layerRect: Rect;
  scale: number;
  /** The layer's drawn scale: the canvas zoom on the Canvas view, else 1. */
  layerScale: number;
  /** The story's visible size in its own pixels (the iframe's viewport). */
  viewport: { width: number; height: number };
  /** The story document's scroll position. */
  scroll: Point;
}

/** The iframe's preview document once it has a body, else null (not loaded yet, or not same-origin). */
export function storyDocument(iframe: HTMLIFrameElement | null): Document | null {
  if (!iframe) return null;
  try {
    const doc = iframe.contentDocument;
    return doc?.body ? doc : null;
  } catch {
    return null;
  }
}

/** The element Storybook renders the story into; selectors in element targets are relative to it. */
export function storyRoot(doc: Document): HTMLElement | null {
  return doc.getElementById('storybook-root');
}

/** Whether the story has rendered (Storybook shows `#storybook-root` and it has content). */
export function storyRendered(doc: Document): boolean {
  const root = storyRoot(doc);
  return !!root && doc.body.classList.contains('sb-show-main') && !!root.firstElementChild;
}

export function rectOf(element: Element): Rect {
  const r = element.getBoundingClientRect();
  const scale = pickerScale(element.ownerDocument);
  return { left: r.left / scale, top: r.top / scale, width: r.width / scale, height: r.height / scale };
}

export function measureFrame(iframe: HTMLIFrameElement, layer: Element): FrameMeasure {
  const iframeRect = rectOf(iframe);
  const viewport = storyViewport(iframe);
  const innerScale = pickerScale(iframe.contentDocument);
  // An enlarged iframe already spans the painted story. Its offsetWidth
  // rounds fractional zoom to a whole pixel, shifting picks near the far edge.
  const scale =
    innerScale > 1 ? frameScale(iframeRect, viewport.width) : frameScale(iframeRect, iframe.offsetWidth) * innerScale;
  const win = iframe.contentWindow;
  const layerRect = rectOf(layer);
  return {
    iframeRect,
    layerRect,
    scale,
    layerScale: frameScale(layerRect, (layer as HTMLElement).offsetWidth ?? 0),
    viewport,
    scroll: { x: win?.scrollX ?? 0, y: win?.scrollY ?? 0 },
  };
}

/** Where Storybook draws highlights (any addon's); one with a menu takes the pointer over its element. */
const HIGHLIGHTS = '#storybook-highlights-root';

/** The topmost story element at a point in the story's client pixels, `inert` or not. */
export function elementAtStoryPoint(doc: Document, point: Point): Element | null {
  const { body } = doc;
  const inert = body.getAttribute('inert');
  if (inert !== null) body.removeAttribute('inert');
  try {
    const scale = pickerScale(doc);
    const hit = doc.elementFromPoint(point.x * scale, point.y * scale);
    if (!hit?.closest(HIGHLIGHTS)) return hit;
    return (
      doc.elementsFromPoint(point.x * scale, point.y * scale).find((element) => !element.closest(HIGHLIGHTS)) ?? null
    );
  } finally {
    if (inert !== null) body.setAttribute('inert', inert);
  }
}

interface StoryHit {
  doc: Document;
  root: HTMLElement;
  /** The element the user means (`pickTarget`), or null for the story as a whole. */
  element: Element | null;
  /** The press in the story's client pixels, or null when it is outside the story's visible area. */
  storyPoint: Point | null;
  measure: FrameMeasure;
}

/**
 * What a page point over a frame's body is on: an element of the story, or the story as a whole
 * (its empty area, its padding, or the part of a grid card around a story scaled down into it).
 * Null when the story has not rendered. With `exact`, the element itself rather than the button or
 * link it is part of.
 */
export function hitStory(
  iframe: HTMLIFrameElement | null,
  layer: Element,
  page: Point,
  { exact = false }: { exact?: boolean } = {},
): StoryHit | null {
  const doc = storyDocument(iframe);
  if (!iframe || !doc || !storyRendered(doc)) return null;
  const root = storyRoot(doc)!;
  const measure = measureFrame(iframe, layer);
  const point = pageToStory(page, measure.iframeRect, measure.scale);
  const inside = point.x >= 0 && point.y >= 0 && point.x < measure.viewport.width && point.y < measure.viewport.height;
  if (!inside) return { doc, root, element: null, storyPoint: null, measure };
  const hit = elementAtStoryPoint(doc, point);
  return { doc, root, element: hit ? pickTarget(hit, root, { exact }) : null, storyPoint: point, measure };
}

/** An element of the story, in layer pixels. */
export function elementLayerRect(element: Element, measure: FrameMeasure): Rect {
  return storyRectToLayer(rectOf(element), measure.iframeRect, measure.layerRect, measure.scale, measure.layerScale);
}

/**
 * The part of an element's layer rect that can be seen: cut to the boxes inside the story that clip
 * it (an inner scroll box) and to the layer, so a highlight never draws past what the story shows.
 */
export function visibleLayerRect(element: Element, measure: FrameMeasure, layer: HTMLElement): Rect {
  let rect = elementLayerRect(element, measure);
  const clip = storyClipRect(element);
  if (clip)
    rect = intersectRects(
      rect,
      storyRectToLayer(clip, measure.iframeRect, measure.layerRect, measure.scale, measure.layerScale),
    );
  return intersectRects(rect, { left: 0, top: 0, width: layer.clientWidth, height: layer.clientHeight });
}

interface IndexEntry {
  title?: unknown;
  importPath?: unknown;
}

function indexEntry(storyId: string): IndexEntry | undefined {
  const preview = (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__ as
    | { storyStoreValue?: { storyIndex?: { entries?: Record<string, IndexEntry> } } }
    | undefined;
  return preview?.storyStoreValue?.storyIndex?.entries?.[storyId];
}

/**
 * Story id, title and story file for an element target, from the story index of the preview the
 * collection page runs in (the same index Storybook serves as `index.json`). Null when the story is not
 * in it.
 */
export function storyFacts(storyId: string): TargetStory | null {
  const entry = indexEntry(storyId);
  if (!entry || typeof entry.title !== 'string' || typeof entry.importPath !== 'string') return null;
  return { storyId, title: entry.title, importPath: entry.importPath };
}

/** `storyFacts`, falling back to Storybook's `index.json` when the preview's index is not available. */
export async function loadStoryFacts(storyId: string): Promise<TargetStory | null> {
  const known = storyFacts(storyId);
  if (known) return known;
  try {
    const response = await fetch(new URL('./index.json', document.baseURI));
    const index = (await response.json()) as { entries?: Record<string, IndexEntry> };
    const entry = index.entries?.[storyId];
    if (entry && typeof entry.title === 'string' && typeof entry.importPath === 'string') {
      return { storyId, title: entry.title, importPath: entry.importPath };
    }
  } catch {
    // Unknown.
  }
  return null;
}

function scrollBoxOf(element: Element, style: CSSStyleDeclaration): ScrollBox {
  return {
    scrollTop: element.scrollTop,
    scrollLeft: element.scrollLeft,
    scrollHeight: element.scrollHeight,
    scrollWidth: element.scrollWidth,
    clientHeight: element.clientHeight,
    clientWidth: element.clientWidth,
    overflowX: style.overflowX,
    overflowY: style.overflowY,
  };
}

/**
 * What a wheel of (`dx`, `dy`) over `hit` should scroll inside the story: the nearest ancestor that
 * can scroll that way (an inner list), else the story document, else null (the page's turn).
 */
export function wheelScroller(doc: Document, hit: Element | null, dx: number, dy: number): Element | null {
  const win = doc.defaultView;
  const scroller = doc.scrollingElement;
  if (!win) return null;
  for (
    let element = hit;
    element && element !== scroller && element !== doc.documentElement;
    element = element.parentElement
  ) {
    if (element === doc.body) continue;
    const style = win.getComputedStyle(element);
    if (canScrollBy(scrollBoxOf(element, style), dx, dy)) return element;
  }
  if (!scroller) return null;
  return canScrollBy(scrollBoxOf(scroller, win.getComputedStyle(scroller)), dx, dy, true) ? scroller : null;
}

/**
 * The part of the story's viewport where `element` can be seen past the boxes inside the story that
 * clip it (overflow other than visible), in story client pixels; null when no box clips it. A box around
 * the element's containing block does not (a fixed or absolute element is drawn outside it), nor does an
 * inline one.
 */
export function storyClipRect(element: Element): Rect | null {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  if (!win) return null;
  let clip: Rect | null = null;
  let { position } = win.getComputedStyle(element);
  for (
    let box = element.parentElement;
    box && box !== doc.body && box !== doc.documentElement;
    box = box.parentElement
  ) {
    const style = win.getComputedStyle(box);
    // Has no box of its own, so it neither clips nor holds anything.
    if (style.display === 'contents') continue;
    // An svg holds everything in it, and clips like a box also when it is inline. Its groups do not clip.
    const inSvg = box.namespaceURI === SVG_NAMESPACE;
    if (!inSvg && !holds(style, position)) continue;
    position = style.position;
    if (inSvg ? !SVG_VIEWPORTS.has(box.localName) : style.display === 'inline') continue;
    const [clipsX, clipsY] = [clipsContent(style.overflowX), clipsContent(style.overflowY)];
    if (!clipsX && !clipsY) continue;
    const inner = insideOf(box);
    if (!clipsX) Object.assign(inner, { left: -FAR, width: 2 * FAR });
    if (!clipsY) Object.assign(inner, { top: -FAR, height: 2 * FAR });
    clip = clip ? intersectRects(clip, inner) : inner;
  }
  return clip;
}

/** Past any story, in px: where a clip ends on an axis that does not clip. Finite, so it can be scaled. */
const FAR = 1e6;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const SVG_VIEWPORTS = new Set(['svg', 'foreignObject']);

/** The area a box shows its content in, in story client pixels. */
function insideOf(box: Element): Rect {
  const parent = box.parentElement;
  const nested =
    box.localName === 'svg' && parent?.namespaceURI === SVG_NAMESPACE && parent.localName !== 'foreignObject';
  const matrix = nested && (parent as Element as SVGGraphicsElement).getScreenCTM();
  if (matrix) {
    // An svg in an svg has no client size, and its bounding rect is that of its shapes.
    const svg = box as SVGSVGElement;
    const scale = pickerScale(box.ownerDocument);
    const [x, y, width, height] = [svg.x, svg.y, svg.width, svg.height].map(({ baseVal }) => baseVal.value);
    return {
      left: (matrix.e + matrix.a * x!) / scale,
      top: (matrix.f + matrix.d * y!) / scale,
      width: (matrix.a * width!) / scale,
      height: (matrix.d * height!) / scale,
    };
  }
  const r = rectOf(box);
  return {
    left: r.left + box.clientLeft,
    top: r.top + box.clientTop,
    width: box.clientWidth,
    height: box.clientHeight,
  };
}

/** Whether a box with this style moves and clips an element in it that has `position`. */
function holds(style: CSSStyleDeclaration, position: string): boolean {
  if (position !== 'fixed' && position !== 'absolute') return true;
  if (containsFixed(style)) return true;
  if (position === 'fixed') return false;
  return (style.position !== 'static' && style.position !== '') || willChange(style).includes('position');
}

/** The properties that make an inline box the containing block of the fixed elements in it. */
const CONTAINS_FIXED_INLINE = ['filter', 'backdrop-filter'];
/** And those that do so for other boxes, which is also what `will-change` does when it names one. */
const CONTAINS_FIXED = [
  ...CONTAINS_FIXED_INLINE,
  'transform',
  'translate',
  'scale',
  'rotate',
  'offset-path',
  'transform-style',
  'perspective',
  'contain',
];

/**
 * Whether a box with this style is the containing block of the fixed elements in it (and so of the absolute
 * ones). A container (`container-type`) is not, nor is one with `contain: size` or `style`.
 */
function containsFixed(style: CSSStyleDeclaration): boolean {
  const set = (value: string | undefined) => !!value && value !== 'none';
  const inline = style.display === 'inline';
  const names = inline ? CONTAINS_FIXED_INLINE : CONTAINS_FIXED;
  if (willChange(style).some((name) => names.includes(name))) return true;
  if (set(style.filter) || set(style.backdropFilter)) return true;
  // Transforms and containment do not apply to an inline box.
  if (inline) return false;
  return (
    set(style.transform) ||
    set(style.translate) ||
    set(style.scale) ||
    set(style.rotate) ||
    set(style.offsetPath) ||
    set(style.perspective) ||
    style.transformStyle === 'preserve-3d' ||
    /paint|layout|strict|content/.test(style.contain ?? '') ||
    /auto|hidden/.test(style.contentVisibility ?? '')
  );
}

/** The properties `will-change` names, without a vendor prefix. */
function willChange(style: CSSStyleDeclaration): string[] {
  return (style.willChange ?? '').split(',').map((name) => name.trim().replace(/^-webkit-/, ''));
}

/** Whether none of `element` can be seen past the boxes inside the story that clip it. */
export function isClippedAway(element: Element): boolean {
  const clip = storyClipRect(element);
  if (!clip) return false;
  const rect = rectOf(element);
  const { width, height } = intersectRects(rect, clip);
  // Less than a pixel is rounding, unless the element itself is that thin.
  return width < Math.min(1, rect.width) || height < Math.min(1, rect.height);
}

/** The boxes inside the story that scroll `element` (nearest first), for bringing it into view. */
export function scrollAncestors(element: Element): Element[] {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const list: Element[] = [];
  if (!win) return list;
  for (
    let box = element.parentElement;
    box && box !== doc.body && box !== doc.documentElement;
    box = box.parentElement
  ) {
    const style = win.getComputedStyle(box);
    if (SCROLLING.has(style.overflowY) || SCROLLING.has(style.overflowX)) list.push(box);
  }
  return list;
}
const SCROLLING = new Set(['auto', 'scroll', 'overlay']);
