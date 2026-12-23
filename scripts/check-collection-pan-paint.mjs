// Panning and zooming a settled canvas must not show blank placeholders. Uses the ordinary setup
// (no COLAB_OVERVIEW images): stories just outside the view load while the canvas is still, and
// stories that have been shown stay loaded. Run with `pnpm check:browser pan-paint`.
import { check, COLLECTION_URL, done, launch, STORIES, waitForCollection } from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const COLS = 12;
const items = Array.from({ length: 24 }, (_, i) => ({
  id: 'item-' + i,
  storyId: STORIES[i % STORIES.length],
  position: { x: (i % COLS) * 480, y: Math.floor(i / COLS) * 340 },
  viewport: { width: 400 },
  height: 250,
}));
await writeCommentCollection({ view: 'canvas', items });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.addInitScript(() => {
  if (window === top)
    sessionStorage.setItem('addon-colab/canvas-viewport/collection', JSON.stringify({ x: 40, y: 40, zoom: 0.8 }));
});
await page.goto(COLLECTION_URL);
await waitForCollection(page, items.length);
const canvas = page.frameLocator('#storybook-preview-iframe').locator('[data-colab-canvas]');

const counts = () =>
  canvas.evaluate((root) => ({
    ready: root.querySelectorAll('[data-story-frame-status="ready"]').length,
    iframes: root.querySelectorAll('[data-story-frame-iframe]').length,
  }));
/** Waits until no story has started or finished loading for a second. */
async function settle() {
  let last = '';
  let since = Date.now();
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    const c = await counts();
    if (JSON.stringify(c) !== last || c.ready !== c.iframes) {
      last = JSON.stringify(c);
      since = Date.now();
    }
    if (Date.now() - since > 1000) return c;
    await page.waitForTimeout(100);
  }
  return counts();
}
/** Runs `gesture`, sampling every animation frame for stories in view that have not painted. */
async function sample(gesture) {
  await canvas.evaluate((root) => {
    const seen = { frames: 0, blank: 0, stories: [] };
    window.panPaint = seen;
    const tick = () => {
      if (window.panPaint !== seen) return;
      const v = root.getBoundingClientRect();
      let blank = false;
      for (const el of root.querySelectorAll('[data-colab-item]')) {
        const b = el.querySelector('[data-status]').getBoundingClientRect();
        const shown = b.left < v.right - 2 && b.right > v.left + 2 && b.top < v.bottom - 2 && b.bottom > v.top + 2;
        if (!shown || el.querySelector('[data-colab-paint="ready"], [data-colab-paint="updating"]')) continue;
        blank = true;
        const id = el.getAttribute('data-colab-item');
        if (!seen.stories.includes(id)) seen.stories.push(id);
      }
      seen.frames++;
      if (blank) seen.blank++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await gesture();
  return canvas.evaluate(() => {
    const seen = window.panPaint;
    window.panPaint = undefined;
    return seen;
  });
}
const box = await canvas.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
const pan = async (dx, steps) => {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(dx, 0);
    await page.waitForTimeout(16);
  }
};
const zoom = async (dy, steps) => {
  await page.keyboard.down('Control');
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(16);
  }
  await page.keyboard.up('Control');
};
const report = (name, seen) => {
  console.log(`  ${name}: ${seen.blank} of ${seen.frames} frames showed a blank story (${seen.stories.join(', ')})`);
  return seen.blank === 0;
};

console.log('  first settle', await settle());
const out = await sample(() => pan(30, 25));
check('a first pan shows no blank story', report('first pan', out), out);
await settle();
// Within the three screens stories stay loaded for (use-near-viewport.ts): to the far end in steps, then back in one sweep.
for (let i = 0; i < 4; i++) {
  await pan(50, 14);
  await settle();
}
console.log('  far end', await counts());
const back = await sample(() => pan(-75, 50));
check('panning back over visited stories shows no blank story', report('return pan', back), back);
await settle();
const zoomed = await sample(() => zoom(30, 10));
check('zooming out over visited stories shows no blank story', report('zoom out', zoomed), zoomed);
check('no page errors', errors.length === 0, errors);
await browser.close();
done();
