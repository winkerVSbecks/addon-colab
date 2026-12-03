// The canvas view (src/canvas-page/canvas-view): story frames placed freely on a surface that pans
// and zooms.
// - items without a placement get one made up (to the right of the placed ones), written only once
//   the layout is edited; the first visit fits every story in view;
// - pan by dragging the background and by scrolling; zoom with pinch (ctrl+wheel) around the
//   pointer, with the controls (10% to 400%), and zoom to fit;
// - move a frame by its header, resize it from its edges; each saves the placement to the file;
// - a story dragged from the sidebar is placed at the drop point;
// - frames far outside the visible area unload, and load again when panned back;
// - after a reload, every frame is where it was, and so is the view.
// Run with `pnpm check:browser collection-canvas`.
import { writeFileSync } from 'node:fs';

import {
  CANVAS_URL,
  COLLECTION_FILE,
  boxInPage,
  check,
  done,
  launch,
  mouseDrag,
  readCanvas,
} from './collection-lib.mjs';

const OUT = process.env.OUT ?? '.';
const placementOf = (id) => readCanvas().items.find((item) => item.id === id)?.placement;
const near = (a, b, tolerance = 1.5) => Math.abs(a - b) <= tolerance;

writeFileSync(
  COLLECTION_FILE,
  JSON.stringify(
    {
      schemaVersion: 2,
      id: 'collection',
      name: 'Collection',
      view: 'canvas',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      items: [
        { id: 'item-0', storyId: 'example-button--primary', placement: { x: 0, y: 0, width: 320 } },
        {
          id: 'item-1',
          storyId: 'example-header--logged-in',
          placement: { x: 400, y: 0, width: 640, height: 240 },
        },
        { id: 'item-2', storyId: 'example-button--secondary' },
        { id: 'item-3', storyId: 'example-header--logged-out', note: 'Check the wrap at tablet widths' },
      ],
      threads: [],
      strokes: [],
    },
    null,
    2,
  ) + '\n',
);
await new Promise((resolve) => setTimeout(resolve, 600));

const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(CANVAS_URL);

/** Runs `fn(doc, arg)` in the canvas page's document. */
const inPage = (fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return new Function('doc', 'arg', `return (${source})(doc, arg)`)(doc, value);
    },
    [fn.toString(), arg],
  );

/** The view (translate and zoom), the canvas's box, and each frame body's box on screen and in the world. */
const state = () =>
  inPage((doc) => {
    const root = doc.querySelector('[data-colab-canvas-view]');
    const surface = doc.querySelector('[data-colab-canvas-surface]');
    if (!root || !surface) return null;
    const match = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(surface.style.transform);
    const [x, y, zoom] = match.slice(1).map(Number);
    const box = root.getBoundingClientRect();
    const items = {};
    for (const item of doc.querySelectorAll('[data-colab-item]')) {
      const body = item.querySelector('[data-story-frame] > [data-status]').getBoundingClientRect();
      items[item.getAttribute('data-colab-item')] = {
        screen: { left: body.left, top: body.top, right: body.right, bottom: body.bottom },
        world: {
          x: (body.left - box.left - x) / zoom,
          y: (body.top - box.top - y) / zoom,
          width: body.width / zoom,
          height: body.height / zoom,
        },
        iframe: !!item.querySelector('iframe[data-story-frame-iframe]'),
        status: item.querySelector('[data-story-frame]').getAttribute('data-story-frame-status'),
      };
    }
    return {
      view: { x, y, zoom },
      root: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
      items,
    };
  });

const allInside = (s) =>
  Object.values(s.items).every(
    (item) =>
      item.screen.left >= s.root.left - 1 &&
      item.screen.right <= s.root.right + 1 &&
      item.screen.top >= s.root.top - 1 &&
      item.screen.bottom <= s.root.bottom + 1,
  );

/** A point in the manager window from a point in the canvas page. */
const iframeBox = async () => (await page.$('#storybook-preview-iframe')).boundingBox();
const toPage = async (point) => {
  const box = await iframeBox();
  return { x: box.x + point.x, y: box.y + point.y };
};

await page.waitForFunction(
  () => {
    const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
    const frames = [...(doc?.querySelectorAll('[data-colab-canvas-view] [data-colab-item] [data-story-frame]') ?? [])];
    return frames.length === 4 && frames.every((frame) => frame.getAttribute('data-story-frame-status') === 'ready');
  },
  null,
  { timeout: 30000 },
);
await page.waitForTimeout(500);

// Opening: unplaced stories get a position; everything is in view.
let s = await state();
check('the canvas view shows the four stories', Object.keys(s.items).length === 4, Object.keys(s.items));
check('first visit: zoomed to fit, every story in view', allInside(s) && s.view.zoom <= 1, s);
check(
  'placed stories are where the file says',
  near(s.items['item-0'].world.x, 0) &&
    near(s.items['item-0'].world.y, 0) &&
    near(s.items['item-1'].world.x, 400) &&
    // The body's box includes its 1px border on each side.
    near(s.items['item-1'].world.width, 640 + 2) &&
    near(s.items['item-1'].world.height, 240 + 2),
  [s.items['item-0'].world, s.items['item-1'].world],
);
check(
  'stories without a placement are laid out to the right of the placed ones, side by side',
  s.items['item-2'].world.x > 1040 &&
    near(s.items['item-2'].world.y, 0) &&
    s.items['item-3'].world.x > s.items['item-2'].world.x + s.items['item-2'].world.width &&
    near(s.items['item-3'].world.y, 0),
  [s.items['item-2'].world, s.items['item-3'].world],
);
check(
  '… and just looking does not write them to the file',
  !placementOf('item-2') && !placementOf('item-3'),
  readCanvas().items,
);
await page.screenshot({ path: `${OUT}/collection-canvas.png` });

// Pan by dragging the background (top-left corner: fit leaves a margin there).
const empty = await toPage({ x: s.root.left + 16, y: s.root.top + 16 });
let before = s;
await page.mouse.move(empty.x, empty.y);
await page.mouse.down();
await page.mouse.move(empty.x + 60, empty.y + 30, { steps: 4 });
await page.mouse.move(empty.x + 100, empty.y + 50, { steps: 4 });
await page.mouse.up();
s = await state();
check(
  'dragging the background pans by the distance dragged, at the same zoom',
  near(s.view.x - before.view.x, 100) && near(s.view.y - before.view.y, 50) && s.view.zoom === before.view.zoom,
  { before: before.view, after: s.view },
);
check('… and moves no story in the file', !placementOf('item-2') && placementOf('item-0').x === 0);

// Pan by scrolling.
before = s;
await page.mouse.move(empty.x + 200, empty.y + 300);
await page.mouse.wheel(40, 120);
await page.waitForTimeout(200);
s = await state();
check(
  'scrolling pans',
  near(s.view.x - before.view.x, -40) && near(s.view.y - before.view.y, -120) && s.view.zoom === before.view.zoom,
  { before: before.view, after: s.view },
);

// Pinch (Chrome sends ctrl+wheel) zooms around the pointer.
before = s;
const anchor = { x: s.items['item-1'].screen.left + 50, y: s.items['item-1'].screen.top + 40 };
const anchorPage = await toPage(anchor);
await page.mouse.move(anchorPage.x, anchorPage.y);
await page.keyboard.down('Control');
await page.mouse.wheel(0, -40);
await page.keyboard.up('Control');
await page.waitForTimeout(200);
s = await state();
const zoomedIn = s.view.zoom > before.view.zoom;
const worldBefore = { x: (anchor.x - before.root.left - before.view.x) / before.view.zoom };
const worldAfter = { x: (anchor.x - s.root.left - s.view.x) / s.view.zoom };
check('pinch zooms in', zoomedIn, { before: before.view.zoom, after: s.view.zoom });
check('… around the pointer (the point under it stays put)', near(worldBefore.x, worldAfter.x, 0.5), {
  worldBefore,
  worldAfter,
});

// Controls: 100%, in and out by steps, kept to 10%…400%.
const preview = page.frameLocator('#storybook-preview-iframe');
const zoomButton = (name) => preview.locator(`[data-colab-zoom="${name}"]`);
await zoomButton('reset').click();
s = await state();
check('the percentage button resets to 100%', s.view.zoom === 1, s.view.zoom);
await zoomButton('in').click();
s = await state();
check('zoom in steps up (110%)', near(s.view.zoom, 1.1, 0.001), s.view.zoom);
for (let i = 0; i < 12; i += 1) if (await zoomButton('in').isEnabled()) await zoomButton('in').click();
s = await state();
check('zoom stops at 400%, and zoom in is then disabled', s.view.zoom === 4 && !(await zoomButton('in').isEnabled()), [
  s.view.zoom,
]);
for (let i = 0; i < 14; i += 1) if (await zoomButton('out').isEnabled()) await zoomButton('out').click();
s = await state();
check(
  'zoom stops at 10%, and zoom out is then disabled',
  near(s.view.zoom, 0.1, 0.001) && !(await zoomButton('out').isEnabled()),
  s.view.zoom,
);
const label = await zoomButton('reset').textContent();
check('… the percentage shows 10%', label.trim() === '10%', label);

// Fit.
await zoomButton('fit').click();
s = await state();
check('zoom to fit brings every story back into view', allInside(s), s);
await page.screenshot({ path: `${OUT}/collection-canvas-fit.png` });

// Move a frame by its header (dragging its title must not open the story).
await zoomButton('reset').click();
await zoomButton('fit').click();
s = await state();
const zoom = s.view.zoom;
const auto = { 'item-2': s.items['item-2'].world, 'item-3': s.items['item-3'].world };
const title = await boxInPage(page, '[data-colab-item="item-0"] [data-story-frame-title]');
const url = page.url();
// mouseDrag ends with a 1px nudge to the right: the pointer moves (121, 90) in all.
const grab = { x: title.x + 10, y: title.y + title.height / 2 };
await mouseDrag(page, grab, { x: grab.x + 120, y: grab.y + 90 });
let placement = placementOf('item-0');
check(
  'dragging a header moves the frame; the new place is saved in the file',
  placement && near(placement.x, 121 / zoom, 2) && near(placement.y, 90 / zoom, 2),
  { placement, zoom },
);
s = await state();
check(
  '… and the frame is shown there',
  near(s.items['item-0'].world.x, placement.x) && near(s.items['item-0'].world.y, placement.y),
  s.items['item-0'].world,
);
check('… without opening the story', page.url() === url, page.url());
const p2 = placementOf('item-2');
const p3 = placementOf('item-3');
check(
  'the first edit writes the made-up positions of the other stories, where they were shown',
  p2 && p3 && near(p2.x, auto['item-2'].x) && near(p2.y, auto['item-2'].y) && near(p3.x, auto['item-3'].x),
  { p2, p3, auto },
);
check(
  '… so they did not move',
  near(s.items['item-2'].world.x, auto['item-2'].x) && near(s.items['item-3'].world.y, auto['item-3'].y),
);

// Resize from the right edge, the bottom edge and the left edge.
const body = async (id) => boxInPage(page, `[data-colab-item="${id}"] [data-story-frame] > [data-status]`);
let box = await body('item-1');
await mouseDrag(
  page,
  { x: box.x + box.width + 1, y: box.y + box.height / 2 },
  { x: box.x + box.width + 101, y: box.y + box.height / 2 },
);
placement = placementOf('item-1');
check(
  'dragging the right edge resizes the width; saved',
  near(placement.width, 640 + 101 / zoom, 3) && placement.x === 400,
  placement,
);
box = await body('item-1');
await mouseDrag(
  page,
  { x: box.x + box.width / 2, y: box.y + box.height + 1 },
  { x: box.x + box.width / 2, y: box.y + box.height + 61 },
);
placement = placementOf('item-1');
check('dragging the bottom edge resizes the height; saved', near(placement.height, 240 + 60 / zoom, 3), placement);
box = await body('item-1');
const right = placement.x + placement.width;
await mouseDrag(page, { x: box.x - 1, y: box.y + box.height / 2 }, { x: box.x + 49, y: box.y + box.height / 2 });
placement = placementOf('item-1');
check(
  'dragging the left edge narrows it and keeps its right edge',
  near(placement.width, 640 + 101 / zoom - 51 / zoom, 3) && near(placement.x + placement.width, right, 1),
  placement,
);
s = await state();
check(
  '… and the frame is shown at its new size',
  near(s.items['item-1'].world.width, placement.width + 2, 2) &&
    near(s.items['item-1'].world.height, placement.height + 2, 2),
  { shown: s.items['item-1'].world, placement },
);

// Drop a story from the sidebar: placed where it is dropped.
const row = (id) => page.locator(`[role="row"][data-item-id="${id}"]`);
if ((await row('example-button').getAttribute('aria-expanded')) !== 'true') await row('example-button').click();
await row('example-button--small').waitFor();
const source = await row('example-button--small').boundingBox();
s = await state();
const dropAt = { x: s.root.left + 200, y: s.root.bottom - 150 };
const dropPage = await toPage(dropAt);
const idsBefore = readCanvas().items.map((item) => item.id);
await mouseDrag(page, { x: source.x + source.width - 44, y: source.y + source.height / 2 }, dropPage);
await page.waitForTimeout(500);
const added = readCanvas().items.find((item) => !idsBefore.includes(item.id));
const expected = {
  x: (dropAt.x - s.root.left - s.view.x) / s.view.zoom,
  y: (dropAt.y - s.root.top - s.view.y) / s.view.zoom,
};
check(
  'a story dropped from the sidebar is added at the drop point',
  added?.storyId === 'example-button--small' &&
    near(added.placement.x, expected.x + 1 / s.view.zoom, 3) &&
    near(added.placement.y, expected.y, 3),
  { added, expected },
);
await page.waitForFunction(
  (id) =>
    !!document.querySelector('#storybook-preview-iframe').contentDocument.querySelector(`[data-colab-item="${id}"]`),
  added?.id,
  { timeout: 5000 },
);
s = await state();
check(
  '… and its frame shows there',
  near(s.items[added.id].world.x, added.placement.x) && near(s.items[added.id].world.y, added.placement.y),
  s.items[added.id]?.world,
);
check('… without navigating', page.url() === url, page.url());
await page.screenshot({ path: `${OUT}/collection-canvas-edited.png` });

// Far away, frames unload; panned back, they load again.
await page.mouse.move(dropPage.x, dropPage.y - 300);
for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 3000);
await page.waitForTimeout(1200);
s = await state();
check(
  'panned far away, every story frame unloads (no iframes left)',
  Object.values(s.items).every((item) => !item.iframe),
  Object.fromEntries(Object.entries(s.items).map(([id, item]) => [id, item.status])),
);
await zoomButton('fit').click();
await page.waitForFunction(
  () =>
    [
      ...document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelectorAll('[data-colab-canvas-view] [data-story-frame]'),
    ].every((frame) => frame.getAttribute('data-story-frame-status') === 'ready'),
  null,
  { timeout: 20000 },
);
s = await state();
check(
  'panned back, they load again',
  Object.values(s.items).every((item) => item.iframe),
  s.items,
);

// Reload: same layout, same view.
await page.waitForTimeout(800);
const layoutBefore = s;
await page.reload();
await page.waitForFunction(
  (count) => {
    const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
    return doc?.querySelectorAll('[data-colab-canvas-view] [data-colab-item]').length === count;
  },
  Object.keys(layoutBefore.items).length,
  { timeout: 30000 },
);
await page.waitForTimeout(1500);
s = await state();
const moved = Object.entries(layoutBefore.items).filter(
  ([id, item]) =>
    !s.items[id] ||
    !near(s.items[id].world.x, item.world.x) ||
    !near(s.items[id].world.y, item.world.y) ||
    !near(s.items[id].world.width, item.world.width),
);
check('after a reload every story is where it was', moved.length === 0, moved);
check(
  '… and the view (pan and zoom) is kept',
  near(s.view.x, layoutBefore.view.x) && near(s.view.y, layoutBefore.view.y) && s.view.zoom === layoutBefore.view.zoom,
  { before: layoutBefore.view, after: s.view },
);

check('no page errors', errors.length === 0, errors);
await browser.close();

// Dark: the canvas follows the manager's theme.
const dark = await launch({ dpr: 1, width: 1440, height: 900, colorScheme: 'dark' });
await dark.page.goto(CANVAS_URL);
await dark.page.waitForTimeout(4000);
await dark.page.screenshot({ path: `${OUT}/collection-canvas-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
