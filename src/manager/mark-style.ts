/**
 * How a thread's mark looks on the story: a ring around the element with a numbered pin on its top-right
 * corner. Storybook's highlight boxes have no content, only CSS, so the mark is a border image: one SVG cut
 * into nine slices, with the pin in the top-right one, drawn outside the box. At the story's top or right edge
 * there is no room outside, so there the pin moves inside the corner.
 */

/** Accent, the outline around the pin, and the digit, on a light and on a dark background. */
export const MARK_COLORS = {
  light: { accent: '#0071c2', ring: '#ffffff', ink: '#ffffff' },
  dark: { accent: '#4cb3ff', ring: '#1b1c1d', ink: '#0b1b26' },
} as const;

/** The edges of the story an element is at, so that a pin on that side of its corner would be cut off. */
export interface AtEdge {
  top: boolean;
  right: boolean;
}

/** The pin's radius, with its outline: the room it needs outside the box. */
export const PIN_RADIUS = 11;
// The slices around a 1px middle that stretches: the top and right ones hold the pin.
const PIN_SLICE = 24;
const PLAIN_SLICE = 16;
const SIZE = PLAIN_SLICE + 1 + PIN_SLICE;
/** How far the image reaches outside the box; at an edge of the story, only the ring does. */
const OUTSET = 12;
const EDGE_OUTSET = 2;
const SLICES = [PIN_SLICE, PIN_SLICE, PLAIN_SLICE, PLAIN_SLICE];

const outsets = ({ top, right }: AtEdge) => [top ? EDGE_OUTSET : OUTSET, right ? EDGE_OUTSET : OUTSET, OUTSET, OUTSET];

function markImage(label: string, dark: boolean, focused: boolean, atEdge: AtEdge): string {
  const { accent, ring, ink } = MARK_COLORS[dark ? 'dark' : 'light'];
  const stroke = focused ? 4 : 2;
  const [top = 0, right = 0, bottom = 0, left = 0] = outsets(atEdge);
  const cx = SIZE - right - (atEdge.right ? PIN_RADIUS : 0);
  const cy = top + (atEdge.top ? PIN_RADIUS : 0);
  const fontSize = label.length > 2 ? 9 : label.length > 1 ? 11 : 13;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<rect x="${left}" y="${top}" width="${SIZE - left - right}" height="${SIZE - top - bottom}" rx="3" fill="none" stroke="${accent}" stroke-width="${stroke}"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${PIN_RADIUS - 1}" fill="${accent}" stroke="${ring}" stroke-width="2"/>` +
    `<text x="${cx}" y="${cy + fontSize * 0.36}" font-family="Arial,Helvetica,sans-serif" font-size="${fontSize}" font-weight="700" text-anchor="middle" fill="${ink}">${label}</text>` +
    '</svg>';
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** The highlight styles of a mark. `more`: other threads are on the same element. */
export function markStyles({
  number,
  more,
  dark,
  focused,
  atEdge,
}: {
  number: number;
  more: boolean;
  dark: boolean;
  focused: boolean;
  atEdge: AtEdge;
}): Record<'styles' | 'hoverStyles' | 'focusStyles', Record<string, string>> {
  const label = `${number > 99 ? 99 : number}${more || number > 99 ? '+' : ''}`;
  const tint = `${MARK_COLORS[dark ? 'dark' : 'light'].accent}22`;
  const px = (values: number[]) => values.map((value) => `${value}px`).join(' ');
  const look = (strong: boolean) => ({
    borderStyle: 'solid',
    borderWidth: '0px',
    borderColor: 'transparent',
    borderImageSource: markImage(label, dark, strong, atEdge),
    borderImageSlice: SLICES.join(' '),
    borderImageWidth: px(SLICES),
    borderImageOutset: px(outsets(atEdge)),
    borderImageRepeat: 'stretch',
    // Set either way: Storybook resets only `background` between states.
    backgroundColor: strong ? tint : 'transparent',
  });
  return { styles: look(focused), hoverStyles: { ...look(focused), backgroundColor: tint }, focusStyles: look(true) };
}

const darkness = new Map<string, boolean | null>();
let pixel: CanvasRenderingContext2D | null | undefined;

/** Whether a computed CSS colour is dark; null when it is (mostly) see-through. Any colour format. */
function isDarkColor(color: string): boolean | null {
  const known = darkness.get(color);
  if (known !== undefined) return known;
  if (pixel === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    pixel = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!pixel) return null;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, alpha = 0] = pixel.getImageData(0, 0, 1, 1).data;
  const dark = alpha < 128 ? null : r * 0.299 + g * 0.587 + b * 0.114 < 128;
  if (darkness.size > 500) darkness.clear();
  darkness.set(color, dark);
  return dark;
}

/** Whether the story is dark around `element`, where its mark is drawn. The story's theme can differ from Storybook's. */
export function isOnDark(element: Element): boolean {
  const win = element.ownerDocument.defaultView;
  for (let box = element.parentElement; win && box; box = box.parentElement) {
    const dark = isDarkColor(win.getComputedStyle(box).backgroundColor);
    if (dark !== null) return dark;
  }
  return false;
}

/**
 * Which edges of the story `element` is at. Of the story, not of what is scrolled into view: a pin cut off by
 * scrolling comes back by scrolling.
 */
export function storyEdges(element: Element, fixed: boolean): AtEdge {
  const { documentElement: page, defaultView: win } = element.ownerDocument;
  const rect = element.getBoundingClientRect();
  const top = rect.top + (fixed ? 0 : (win?.scrollY ?? 0));
  const right = rect.right + (fixed ? 0 : (win?.scrollX ?? 0));
  const width = fixed || right <= page.clientWidth ? page.clientWidth : page.scrollWidth;
  return { top: top < PIN_RADIUS, right: width - right < PIN_RADIUS };
}
