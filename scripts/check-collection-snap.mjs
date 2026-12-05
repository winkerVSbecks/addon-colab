// Snapping a dragged story to the other stories (src/collection-page/canvas/canvas-snapping.ts,
// SnapGuides.tsx, CollectionPage.tsx), at 25%, 100% and 200% zoom:
// - dragging a story's left edge to within a few screen px of another story's right edge, and its
//   top near the other's top, snaps it there and shows a vertical and a horizontal guide while dragging;
// - the saved position is the snapped one, and the guides go away on drop;
// - with Alt held the story goes exactly where it is dragged, with no guides; pressing Alt mid-drag
//   (the pointer still) removes the guides at once;
// - arrow-key nudges do not snap;
// - light and dark screenshots of the guides.
// Run with `pnpm check:browser collection-snap`.
import { writeFileSync } from 'node:fs';

import {
  boxInPage,
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  STORIES,
  waitForCollection,
  writeCollection,
} from './collection-lib.mjs';

const OUT = process.env.OUT ?? '.';
/** The dragged story's left edge ends this far past the target's right edge, and its top this far below its top (screen px). */
const OFF = { x: 4, y: 5 };

async function place(positions) {
  const file = readCollection();
  file.items = file.items.map((item) => ({ ...item, position: positions[item.id] }));
  writeFileSync(COLLECTION_FILE, JSON.stringify(file, null, 2) + '\n');
  await new Promise((resolve) => setTimeout(resolve, 600));
}

async function open(page, zoom) {
  await page.evaluate((zoom) => {
    const win = document.querySelector('#storybook-preview-iframe').contentWindow;
    win.sessionStorage.setItem('addon-colab/canvas-viewport/collection', JSON.stringify({ x: 40, y: 40, zoom }));
  }, zoom);
  await page.reload();
  await waitForCollection(page, 2);
  await page.waitForTimeout(1200);
}

const inPage = (page, fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return new Function('doc', 'arg', `return (${source})(doc, arg)`)(doc, value);
    },
    [fn.toString(), arg],
  );

const state = (page) =>
  inPage(page, (doc) => ({
    zoom: Number(doc.querySelector('[data-colab-zoom-level]')?.getAttribute('data-colab-zoom-level')),
    items: Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((item) => {
        const [x, y] = item.getAttribute('data-colab-position').split(',').map(Number);
        return [item.getAttribute('data-colab-item'), { x, y, width: item.offsetWidth, height: item.offsetHeight }];
      }),
    ),
    guides: [...doc.querySelectorAll('[data-colab-snap-guide]')].map((guide) => ({
      axis: guide.getAttribute('data-colab-snap-guide'),
      position: Number(guide.getAttribute('data-colab-snap-position')),
      width: guide.getBoundingClientRect().width,
      height: guide.getBoundingClientRect().height,
      color: getComputedStyle(guide).backgroundColor,
    })),
  }));

/**
 * Drags item-1 by its title bar so its top-left lands `OFF` screen px right of and below item-0's
 * top-right corner. Calls `during` with the pointer still down, then drops.
 */
async function dragNextTo(page, { alt = false, during } = {}) {
  const before = await state(page);
  const { zoom } = before;
  const target = before.items['item-0'];
  const moving = before.items['item-1'];
  const title = await boxInPage(page, '[data-colab-item="item-1"] [data-story-frame-title]');
  const from = { x: title.x + 10, y: title.y + title.height / 2 };
  const dx = (target.x + target.width - moving.x) * zoom + OFF.x;
  const dy = (target.y - moving.y) * zoom + OFF.y;
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.waitForTimeout(150);
  const result = { before, mid: await state(page), extra: during ? await during() : undefined };
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
  await page.waitForTimeout(800);
  result.after = await state(page);
  result.saved = readCollection().items.find((item) => item.id === 'item-1').position;
  return result;
}

await writeCollection({ storyIds: [STORIES[0], STORIES[3]] });
const start = { 'item-0': { x: 0, y: 0 }, 'item-1': { x: 60, y: 220 } };
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 2);

for (const zoom of [0.25, 1, 2]) {
  const at = `${zoom * 100}%`;
  await place(start);
  await open(page, zoom);
  const { before, mid, after, saved } = await dragNextTo(page, {
    during: zoom === 1 ? () => page.screenshot({ path: `${OUT}/collection-snap-guides.png` }) : undefined,
  });
  const target = before.items['item-0'];
  const snapped = { x: target.x + target.width, y: target.y };
  check(`${at}: the zoom is ${at}`, before.zoom === zoom, before.zoom);
  check(
    `${at}: while dragging, the story snaps to the other's right edge and top`,
    mid.items['item-1'].x === snapped.x && mid.items['item-1'].y === snapped.y,
    { shown: mid.items['item-1'], snapped },
  );
  const vertical = mid.guides.find((guide) => guide.axis === 'x' && guide.position === snapped.x);
  const horizontal = mid.guides.find((guide) => guide.axis === 'y' && guide.position === snapped.y);
  check(
    `${at}: … with a vertical guide on the shared edge and a horizontal one on the shared top, 1px thick`,
    !!vertical && !!horizontal && Math.abs(vertical.width - 1) < 0.2 && Math.abs(horizontal.height - 1) < 0.2,
    mid.guides,
  );
  check(
    `${at}: the guides are the theme's accent colour (color.secondary)`,
    mid.guides.every((guide) => guide.color === 'rgb(0, 109, 235)'),
    mid.guides.map((guide) => guide.color),
  );
  check(`${at}: the saved position is the snapped one`, saved?.x === snapped.x && saved?.y === snapped.y, {
    saved,
    snapped,
  });
  check(`${at}: the guides go away on drop`, after.guides.length === 0, after.guides);
}

// --- Alt turns snapping off ------------------------------------------------------------------------
await place(start);
await open(page, 1);
{
  const { before, mid, saved } = await dragNextTo(page, { alt: true });
  const target = before.items['item-0'];
  const free = { x: target.x + target.width + OFF.x, y: target.y + OFF.y };
  check(
    'Alt held: the story goes exactly where it is dragged, with no guides',
    mid.guides.length === 0 && saved?.x === free.x && saved?.y === free.y,
    { saved, free, guides: mid.guides },
  );
}
await place(start);
await open(page, 1);
{
  const { mid, extra } = await dragNextTo(page, {
    during: async () => {
      await page.keyboard.down('Alt');
      await page.waitForTimeout(150);
      const held = await state(page);
      await page.keyboard.up('Alt');
      await page.waitForTimeout(150);
      return { held, released: await state(page) };
    },
  });
  check(
    'pressing Alt mid-drag, the pointer still, unsnaps the story and removes the guides; releasing it snaps again',
    mid.guides.length > 0 &&
      extra.held.guides.length === 0 &&
      extra.held.items['item-1'].x !== mid.items['item-1'].x &&
      extra.released.guides.length > 0 &&
      extra.released.items['item-1'].x === mid.items['item-1'].x,
    { mid: mid.items['item-1'], held: extra.held.items['item-1'], released: extra.released.items['item-1'] },
  );
}

// --- Arrow-key nudges do not snap ----------------------------------------------------------------------
{
  const s = await state(page);
  const target = s.items['item-0'];
  await place({ ...start, 'item-1': { x: target.x + target.width + 3, y: 300 } });
  await open(page, 1);
  const grip = page
    .frameLocator('#storybook-preview-iframe')
    .locator('[data-colab-item="item-1"] [data-colab-item-grip]');
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(800);
  const saved = readCollection().items.find((item) => item.id === 'item-1').position;
  check(
    'an arrow-key nudge moves by its step (10px), not to the edge 3px away',
    saved?.x === target.x + target.width + 3 - 10,
    { saved, edge: target.x + target.width },
  );
}

check('no page errors', errors.length === 0, errors);
await browser.close();

// Dark: the guides on the dark theme.
await place(start);
const dark = await launch({ dpr: 1, width: 1440, height: 900, colorScheme: 'dark' });
await dark.page.goto(COLLECTION_URL);
await waitForCollection(dark.page, 2);
await open(dark.page, 1);
await dragNextTo(dark.page, {
  during: () => dark.page.screenshot({ path: `${OUT}/collection-snap-guides-dark.png` }),
});
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
