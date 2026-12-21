import { expect, test } from 'vitest';

import { CANVAS_MOVED_EVENT } from '../comments/frame-geometry';
import { hitStory } from '../comments/story-dom';
import { measureNaturalStoryHeight } from './frame-url';
import { openPausedFrame } from './paused-frame';

function story(canvas: HTMLElement, left: number) {
  const body = canvas.appendChild(document.createElement('div'));
  body.style.cssText = `position:absolute;left:${left}px;width:480px;height:240px;overflow:hidden`;
  canvas.appendChild(document.createElement('style')).textContent =
    '[data-colab-canvas] iframe { width:100%;height:100% }';
  const iframe = body.appendChild(document.createElement('iframe'));
  iframe.style.cssText = 'display:block;border:0';
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><style id="storybook-freeze-after-finished">
    body { margin: 0; padding: 16px }
    h1 { margin: 0; font: 32px/40px monospace }
    @media (max-width: 470px) { h1 { font-size: 16px } }
    button { display:block; margin: 12px 0 17px 240px; transform: translateX(8px) }
    aside { position:fixed; bottom:10px; right:10px }
  </style><body class="sb-show-main"><div id="storybook-root"><h1>A heading that wraps onto two lines</h1><button>OK</button></div>
  <aside>Fixed</aside>`);
  doc.close();
  const close = openPausedFrame(iframe, doc);
  return { body, iframe, doc, close };
}

test('a picker adding child bounds to the iframe origin sees the painted story after zoom and pan', async () => {
  const canvas = document.body.appendChild(document.createElement('div'));
  canvas.dataset.colabCanvas = '';
  canvas.style.cssText = 'position:fixed;inset:0;transform-origin:0 0';
  const first = story(canvas, 0);
  const second = story(canvas, 500);
  try {
    const targets = [
      [first, 'h1'],
      [second, 'button'],
      [first, 'aside'],
    ] as const;
    const samples = targets.map(([frame, selector]) => {
      const element = frame.doc.querySelector(selector)!;
      return { ...frame, element, original: element.getBoundingClientRect() };
    });
    const height = measureNaturalStoryHeight(first.doc, first.iframe);
    expect(height).toBe(80 + 12 + first.doc.querySelector('button')!.offsetHeight + 17 + 32);
    for (const zoom of [0.15, 0.05, 0.5, 1]) {
      for (const pan of [20, 85]) {
        canvas.style.transform = `translate(${pan}px, ${pan}px) scale(${zoom})`;
        canvas.style.setProperty('--colab-unzoom', String(1 / zoom));
        canvas.dispatchEvent(new Event(CANVAS_MOVED_EVENT));
        await new Promise(requestAnimationFrame);
        for (const { body, iframe, doc, element, original } of samples) {
          const frame = iframe.getBoundingClientRect();
          const clip = body.getBoundingClientRect();
          const rect = element.getBoundingClientRect();
          for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
            const origin = edge === 'left' || edge === 'right' ? 'left' : 'top';
            expect(frame[origin] + rect[edge]).toBeCloseTo(clip[origin] + original[edge] * zoom, 2);
          }
          const x = rect.left + rect.width / 2;
          const y = rect.top + rect.height / 2;
          expect(document.elementFromPoint(frame.left + x, frame.top + y)).toBe(iframe);
          expect(doc.elementFromPoint(x, y)).toBe(element);
          expect(doc.defaultView!.innerWidth).toBe(480);
          expect(doc.querySelector('h1')!.offsetHeight).toBe(80);
          if (element.localName === 'button') {
            const hit = hitStory(iframe, body, { x: frame.left + x, y: frame.top + y });
            expect(hit?.element).toBe(element);
            expect(hit?.storyPoint?.x).toBeCloseTo(original.left + original.width / 2);
          }
        }
        expect(measureNaturalStoryHeight(first.doc, first.iframe)).toBe(height);
        expect(first.iframe.hasAttribute('data-story-frame-scaled')).toBe(zoom < 1);
      }
    }
  } finally {
    first.close();
    second.close();
    canvas.remove();
  }
});

test('keeps the document scroll position and fixed controls', async () => {
  const canvas = document.body.appendChild(document.createElement('div'));
  canvas.dataset.colabCanvas = '';
  const { doc, iframe, close } = story(canvas, 0);
  try {
    doc.body.style.height = '1000px';
    const win = doc.defaultView!;
    const height = doc.documentElement.scrollHeight;
    win.scrollTo(0, 100);
    const button = doc.querySelector('button')!;
    const fixed = doc.querySelector('aside')!;
    const top = button.getBoundingClientRect().top;
    const bottom = fixed.getBoundingClientRect().bottom;
    canvas.style.setProperty('--colab-unzoom', '2');
    canvas.dispatchEvent(new Event(CANVAS_MOVED_EVENT));
    await new Promise(requestAnimationFrame);
    expect(doc.documentElement.scrollHeight).toBe(height);
    expect(win.scrollY).toBe(100);
    expect(button.getBoundingClientRect().top).toBeCloseTo(top / 2);
    expect(fixed.getBoundingClientRect().bottom).toBeCloseTo(bottom / 2);
    win.scrollTo(0, 150);
    await new Promise(requestAnimationFrame);
    expect(button.getBoundingClientRect().top).toBeCloseTo((top - 50) / 2);
    expect(fixed.getBoundingClientRect().bottom).toBeCloseTo(bottom / 2);
    close();
    canvas.dispatchEvent(new Event(CANVAS_MOVED_EVENT));
    expect(iframe.style.scale).toBe('');
    expect(button.getBoundingClientRect().top).toBeCloseTo(top - 50);
    expect(fixed.getBoundingClientRect().bottom).toBeCloseTo(bottom);
  } finally {
    close();
    canvas.remove();
  }
});

test('leaves a transformed document root under author control', () => {
  const canvas = document.body.appendChild(document.createElement('div'));
  canvas.dataset.colabCanvas = '';
  const { doc, iframe, close } = story(canvas, 0);
  try {
    doc.documentElement.style.transform = 'rotate(1deg)';
    const before = doc.querySelector('h1')!.getBoundingClientRect();
    canvas.style.setProperty('--colab-unzoom', '2');
    canvas.dispatchEvent(new Event(CANVAS_MOVED_EVENT));
    expect(iframe.style.scale).toBe('');
    expect(doc.querySelector('h1')!.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
  } finally {
    close();
    canvas.remove();
  }
});

test('opted-in enlarged previews expose the right and bottom edges without rewrapping', async () => {
  const meta = document.head.appendChild(document.createElement('meta'));
  meta.name = 'colab-native-picker';
  const canvas = document.body.appendChild(document.createElement('div'));
  canvas.dataset.colabCanvas = '';
  canvas.style.cssText = 'position:fixed;inset:0;transform-origin:0 0';
  const { doc, iframe, close, body } = story(canvas, 0);
  try {
    const before = measureNaturalStoryHeight(doc, iframe);
    const heading = doc.querySelector('h1')!;
    const original = heading.getBoundingClientRect();
    for (const zoom of [1.146, 1.542, 1.5, 2, 0.5, 1.15, 1]) {
      canvas.style.transform = `scale(${zoom})`;
      canvas.style.setProperty('--colab-unzoom', String(1 / zoom));
      canvas.dispatchEvent(new Event(CANVAS_MOVED_EVENT));
      await new Promise(requestAnimationFrame);
      expect(measureNaturalStoryHeight(doc, iframe)).toBe(before);
      const rect = heading.getBoundingClientRect();
      expect(rect.right).toBeCloseTo(original.right * zoom, 2);
      expect(rect.bottom).toBeCloseTo(original.bottom * zoom, 2);
      expect(heading.offsetHeight).toBe(80);
      expect(document.elementFromPoint(rect.right - 4, rect.bottom - 4)).toBe(iframe);
      expect(doc.elementFromPoint(rect.right - 4, rect.bottom - 4)).toBe(heading);
      const fixed = doc.querySelector('aside')!.getBoundingClientRect();
      expect(Math.abs(fixed.bottom - 230 * zoom)).toBeLessThan(1);
      const hit = hitStory(iframe, body, { x: rect.right - 4, y: rect.bottom - 4 });
      expect(hit?.element).toBe(heading);
      expect(hit?.measure.viewport).toEqual({ width: 480, height: 240 });
      expect(hit?.storyPoint?.x).toBeCloseTo(original.right - 4 / zoom, 1);
    }
    const responsive = doc.head.appendChild(doc.createElement('style'));
    responsive.textContent = '@media (min-width:500px) { h1 {display:none} }';
    canvas.style.setProperty('--colab-unzoom', '0.5');
    canvas.dispatchEvent(new Event(CANVAS_MOVED_EVENT));
    expect(heading.offsetHeight).toBe(80);
    expect(doc.defaultView!.innerWidth).toBe(480);
  } finally {
    close();
    canvas.remove();
    meta.remove();
  }
});
