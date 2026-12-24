import { viewportCheck, watchViewportResponse } from './native-picker';
import { CANVAS_ZOOM_SETTLED_EVENT } from '../comments/frame-geometry';

// A native picker adds a child client rect to the iframe origin without applying
// the canvas transform. Move the scale across that boundary and keep the story
// at its layout width. The stage clips the iframe to its painted area.
const scales = new WeakMap<Document, { scale: number; style: HTMLStyleElement; iframe: HTMLIFrameElement }>();

/** CoLab stores points in story pixels, independent of how the preview is drawn. */
export function pickerScale(doc: Document | null): number {
  return (doc && scales.get(doc)?.scale) ?? 1;
}

/** The stage retains the story's CSS dimensions even when the paint area grows. */
export function storyViewport(iframe: HTMLIFrameElement) {
  const box = pickerScale(iframe.contentDocument) > 1 ? (iframe.parentElement ?? iframe) : iframe;
  return { width: box.clientWidth, height: box.clientHeight };
}

/** Measure or reveal content in layout pixels, restoring the scale before paint. */
export function withoutPickerScale<T>(doc: Document, measure: () => T): T {
  const state = scales.get(doc);
  if (!state || state.style.disabled) return measure();
  const { style, iframe, scale } = state;
  const { width, height } = iframe.style;
  if (scale > 1) {
    iframe.style.width = '';
    if (height !== '0px') iframe.style.height = '';
  }
  style.disabled = true;
  try {
    return measure();
  } finally {
    if (scale > 1) {
      iframe.style.width = width;
      iframe.style.height = height;
    }
    style.disabled = false;
  }
}

export function syncPickerScale(iframe: HTMLIFrameElement, doc: Document): () => void {
  const canvas = iframe.closest<HTMLElement>('[data-colab-canvas]');
  const win = doc.defaultView;
  if (!canvas || !win) return () => {};

  const style = doc.createElement('style');
  const html = doc.documentElement;
  const viewport = viewportCheck(iframe, doc, style);
  let stopResponse: (() => void) | undefined;
  let responsive = false;
  let unchanged: (() => boolean) | undefined;
  let layoutWidth = 0;
  const restoreSize = () => {
    iframe.style.removeProperty('width');
    iframe.style.removeProperty('height');
  };
  let rootStyle: CSSStyleDeclaration;
  let fixedStyle: CSSStyleDeclaration;
  let fixed: HTMLElement[] | undefined;
  const position = () => {
    // Scale around the visible origin, including a restored document scroll.
    const { scrollX, scrollY } = win;
    const origin = `${scrollX}px ${scrollY}px`;
    rootStyle.transformOrigin = origin;
    fixedStyle.translate = origin;

    // A transformed root holds viewport-fixed controls. Only look for them on
    // the first document scroll, leaving controls in other containing blocks alone.
    if (!fixed && (scrollX || scrollY)) {
      fixed = Array.from(doc.body.querySelectorAll<HTMLElement>('*')).filter((el) => {
        if (el.offsetParent !== html) return false;
        const css = win.getComputedStyle(el);
        return css.position === 'fixed' && css.translate === 'none';
      });
      fixed.forEach((el) => el.setAttribute('data-colab-fixed', ''));
    }
  };

  const reset = () => {
    stopResponse?.();
    stopResponse = undefined;
    if (pickerScale(doc) > 1) restoreSize();
    unchanged = undefined;
    if (!scales.delete(doc)) return;
    iframe.removeAttribute('data-story-frame-scaled');
    win.removeEventListener('scroll', position);
    style.remove();
    fixed?.forEach((el) => el.removeAttribute('data-colab-fixed'));
    fixed = undefined;
    iframe.style.removeProperty('scale');
    iframe.style.removeProperty('transform-origin');
  };

  const sync = () => {
    const inverse = Number(canvas.style.getPropertyValue('--colab-unzoom'));
    if (!Number.isFinite(inverse) || inverse <= 0 || inverse === 1) return reset();
    const scale = 1 / inverse;
    if (pickerScale(doc) === scale) return;
    stopResponse?.();
    if (scale > 1 && pickerScale(doc) <= 1) {
      if (responsive) return reset();
      if (iframe.style.width || iframe.style.height || win.scrollX || win.scrollY) return reset();
      layoutWidth = iframe.clientWidth;
      unchanged = viewport.prepare();
      if (!unchanged || !layoutWidth) return reset();
    }
    if (!scales.has(doc)) {
      // Changing the origin would also move an author's transform.
      if (iframe.style.scale || iframe.style.transformOrigin || iframe.style.transform) return;
      const root = win.getComputedStyle(html);
      if (root.transform !== 'none' || root.scale !== 'none' || root.rotate !== 'none' || root.translate !== 'none')
        return;
      // Give fixed descendants the viewport as their containing block. Reserve
      // any overflow outside that box so scaling cannot shrink the scroll range.
      const overflow =
        html.scrollHeight > html.clientHeight ? `margin-bottom: max(0px, ${html.scrollHeight}px - 100vh);` : '';
      style.textContent = `html { height: 100%; ${overflow} } [data-colab-fixed] {}`;
      doc.head.appendChild(style);
      if (!style.sheet) {
        style.remove();
        return;
      }
      rootStyle = (style.sheet.cssRules[0] as CSSStyleRule).style;
      fixedStyle = (style.sheet.cssRules[1] as CSSStyleRule).style;
      rootStyle.scale = String(scale);
      position();
      iframe.setAttribute('data-story-frame-scaled', '');
      iframe.style.transformOrigin = '0 0';
      win.addEventListener('scroll', position);
    } else {
      rootStyle.scale = String(scale);
    }
    if (pickerScale(doc) > 1 && scale < 1) {
      restoreSize();
      unchanged = undefined;
      rootStyle.width = '';
      rootStyle.height = '100%';
    }
    scales.set(doc, { scale, style, iframe });
    iframe.style.scale = String(inverse);
    if (scale > 1) {
      // Keep line lengths independent of fractional viewport rounding.
      rootStyle.width = layoutWidth + 'px';
      rootStyle.height = inverse * 100 + '%';
      iframe.style.width = iframe.style.height = scale * 100 + '%';
      if (!unchanged?.()) return reset();
      stopResponse = watchViewportResponse(doc, () => {
        responsive = true;
        reset();
      });
    }
  };
  sync();
  canvas.addEventListener(CANVAS_ZOOM_SETTLED_EVENT, sync);
  return () => {
    canvas.removeEventListener(CANVAS_ZOOM_SETTLED_EVENT, sync);
    viewport.dispose();
    reset();
  };
}
