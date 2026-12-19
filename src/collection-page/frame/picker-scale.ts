import { CANVAS_MOVED_EVENT } from '../comments/frame-geometry';

// A native picker adds a child client rect to the iframe origin without applying
// the canvas transform. Keep the viewport at story size and move the scale across
// that boundary. The stage clips the enlarged iframe to its painted area.
const scales = new WeakMap<Document, { scale: number; style: HTMLStyleElement }>();

/** CoLab stores points in story pixels, independent of how the preview is drawn. */
export function pickerScale(doc: Document | null): number {
  return (doc && scales.get(doc)?.scale) ?? 1;
}

/** Measure or reveal content in layout pixels, restoring the scale before paint. */
export function withoutPickerScale<T>(doc: Document, measure: () => T): T {
  const style = scales.get(doc)?.style;
  if (!style || style.disabled) return measure();
  style.disabled = true;
  try {
    return measure();
  } finally {
    style.disabled = false;
  }
}

export function syncPickerScale(iframe: HTMLIFrameElement, doc: Document): () => void {
  const canvas = iframe.closest<HTMLElement>('[data-colab-canvas]');
  const win = doc.defaultView;
  if (!canvas || !win) return () => {};

  const style = doc.createElement('style');
  const html = doc.documentElement;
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
    if (!Number.isFinite(inverse) || inverse <= 1) return reset();
    const scale = 1 / inverse;
    if (pickerScale(doc) === scale) return;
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
    scales.set(doc, { scale, style });
    iframe.style.scale = String(inverse);
  };
  sync();
  canvas.addEventListener(CANVAS_MOVED_EVENT, sync);
  return () => {
    canvas.removeEventListener(CANVAS_MOVED_EVENT, sync);
    reset();
  };
}
