// Stories on the Canvas view are the same as in the other views, and the width handle:
// - the same story at the same viewport has the same frame URL, the same iframe size and the same
//   rendered layout in Rows and in Canvas (at 100% zoom);
// - dragging a story's width handle at 50% zoom changes its width by twice the drag, live (the story
//   re-lays out; its iframe is not reloaded while dragging), shows the width beside the handle, does
//   not move the story or pan, and saves a custom per-story viewport width once, on release;
// - near a viewport's width it snaps (8 screen px at any zoom), names the viewport, and saves that
//   viewport by name: the frame's viewport menu shows it selected; Alt turns snapping off;
// - the handle is a focusable slider: arrow keys step 10px (50 with Shift), Page Up/Down jump to the
//   next viewport; saved once the keys stop;
// - "Default" in the viewport menu removes the width again.
// Run with `pnpm check:browser collection-canvas-width`.
import { writeFileSync } from 'node:fs';

import {
  COLLECTION_FILE,
  COLLECTION_URL,
  boxInPage,
  check,
  done,
  launch,
  readCollection,
  waitForCollection,
} from './collection-lib.mjs';

/** Writes the test collection with `items`. */
async function writeCanvas(items, view) {
  writeFileSync(
    COLLECTION_FILE,
    JSON.stringify(
      {
        schemaVersion: 3,
        id: 'collection',
        name: 'Collection',
        view,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        items,
        threads: [],
      },
      null,
      2,
    ) + '\n',
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
}

const inPage = (page, fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return new Function('doc', 'arg', `return (${source})(doc, arg)`)(doc, value);
    },
    [fn.toString(), arg],
  );

/** A story frame's URL, iframe size and the boxes of the story's elements (relative to its body). */
const frameFacts = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) => {
      const item = doc.querySelector(`[data-colab-item="${itemId}"]`);
      const iframe = item?.querySelector('iframe[data-story-frame-iframe]');
      const story = iframe?.contentDocument;
      if (!story?.querySelector('#storybook-root > *')) return null;
      const origin = story.body.getBoundingClientRect();
      const layout = [...story.querySelectorAll('#storybook-root *')].slice(0, 40).map((el) => {
        const r = el.getBoundingClientRect();
        return [
          el.tagName,
          Math.round(r.left - origin.left),
          Math.round(r.top - origin.top),
          Math.round(r.width),
          Math.round(r.height),
        ].join(':');
      });
      const rect = item.getBoundingClientRect();
      return {
        src: iframe.getAttribute('src'),
        width: iframe.offsetWidth,
        height: iframe.offsetHeight,
        innerWidth: iframe.contentWindow.innerWidth,
        layout,
        position: item.getAttribute('data-colab-position'),
        left: rect.left,
        top: rect.top,
        mark: iframe.contentWindow.__mark ?? null,
        handle: item.querySelector('[data-colab-width-handle]') && {
          now: Number(item.querySelector('[data-colab-width-handle]').getAttribute('aria-valuenow')),
          text: item.querySelector('[data-colab-width-handle]').getAttribute('aria-valuetext'),
        },
        label: item.querySelector('[data-colab-width-label]')?.textContent ?? null,
        menu:
          item.querySelector('[data-colab-viewport-menu="item"]')?.getAttribute('data-colab-viewport-label') ?? null,
      };
    },
    itemId,
  );

const markFrame = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) => {
      doc.querySelector(`[data-colab-item="${itemId}"] iframe`).contentWindow.__mark = 'kept';
    },
    itemId,
  );

const waitReady = (page, itemId) =>
  page.waitForFunction(
    (itemId) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const frame = doc.querySelector(`[data-colab-item="${itemId}"] [data-story-frame]`);
      const story = frame?.querySelector('iframe')?.contentDocument;
      return (
        frame?.getAttribute('data-story-frame-status') === 'ready' && !!story?.querySelector('#storybook-root > *')
      );
    },
    itemId,
    { timeout: 30000 },
  );

/** The width handle's box, once focusing it has panned it into view. */
async function handleBox(page) {
  await page
    .frameLocator('#storybook-preview-iframe')
    .locator('[data-colab-item="item-b"] [data-colab-width-handle]')
    .focus();
  await page.waitForTimeout(200);
  return boxInPage(page, '[data-colab-item="item-b"] [data-colab-width-handle]');
}

const itemOf = (id) => readCollection().items.find((item) => item.id === id);
const settle = (page, ms = 300) => page.waitForTimeout(ms);

// Header (responsive) at Large mobile (414) on its own; Button with no viewport.
await writeCanvas(
  [
    { id: 'item-h', storyId: 'example-header--logged-in', viewport: { name: 'mobile2' }, position: { x: 0, y: 0 } },
    { id: 'item-b', storyId: 'example-button--primary', position: { x: 600, y: 0 } },
  ],
  'rows',
);
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 2);
await waitReady(page, 'item-h');
await settle(page, 800);
const preview = page.frameLocator('#storybook-preview-iframe');
const inRows = await frameFacts(page, 'item-h');

// --- Same story, same frame in Rows and in Canvas ------------------------------------------------------
await preview.locator('[data-colab-view="canvas"]').click();
await page.waitForFunction(() =>
  document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-canvas]'),
);
await preview.locator('[data-colab-zoom="reset"]').click();
await waitReady(page, 'item-h');
await settle(page, 800);
const inCanvas = await frameFacts(page, 'item-h');
check('Rows and Canvas load the same frame URL', inRows.src === inCanvas.src, {
  rows: inRows.src,
  canvas: inCanvas.src,
});
check(
  'Rows and Canvas give the iframe the same size',
  inRows.width === inCanvas.width && inRows.height === inCanvas.height && inCanvas.width === 414,
  { rows: [inRows.width, inRows.height], canvas: [inCanvas.width, inCanvas.height] },
);
check(
  'Rows and Canvas render the same layout at 100%',
  JSON.stringify(inRows.layout) === JSON.stringify(inCanvas.layout),
  {
    rows: inRows.layout.slice(0, 6),
    canvas: inCanvas.layout.slice(0, 6),
  },
);
const button = await frameFacts(page, 'item-b');
check('a story with no viewport is 480 wide on the canvas, as in Columns', button.width === 480, button.width);

// --- Drag the width at 50% ------------------------------------------------------------------------------
for (let i = 0; i < 3; i += 1) {
  await preview.locator('[data-colab-zoom="out"]').click();
  await settle(page, 150);
}
await waitReady(page, 'item-b');
await markFrame(page, 'item-b');
const startB = await frameFacts(page, 'item-b');
const transformBefore = await inPage(
  page,
  (doc) => doc.querySelector('[data-colab-canvas]').firstElementChild.style.transform,
);
let handle = await handleBox(page);
const grab = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
await page.mouse.move(grab.x, grab.y);
await page.mouse.down();
await page.mouse.move(grab.x + 25, grab.y, { steps: 4 });
await page.mouse.move(grab.x + 50, grab.y + 30, { steps: 4 });
await settle(page);
let mid = await frameFacts(page, 'item-b');
check(
  'mid-drag at 50%: 50 screen px make the story 100 px wider',
  mid.width === 580 && mid.innerWidth === 580,
  mid.width,
);
check('mid-drag the width is shown beside the handle', mid.label === '580 px', mid.label);
check('mid-drag the story re-lays out without reloading', mid.mark === 'kept');
check('mid-drag the slider says the width', mid.handle.now === 580 && mid.handle.text === '580 pixels', mid.handle);
await page.mouse.up();
await settle(page, 800);
let after = await frameFacts(page, 'item-b');
check(
  'release saves a custom per-story width, once',
  JSON.stringify(itemOf('item-b').viewport) === '{"width":580}',
  itemOf('item-b'),
);
check(
  'the drag did not move the story',
  after.position === startB.position && Math.abs(after.left - startB.left) < 1 && Math.abs(after.top - startB.top) < 1,
  { before: startB, after },
);
check(
  'the drag did not pan the canvas',
  (await inPage(page, (doc) => doc.querySelector('[data-colab-canvas]').firstElementChild.style.transform)) ===
    transformBefore,
);
check('the frame header viewport menu shows the new width', after.menu === '580px', after.menu);

// --- Snap to a viewport --------------------------------------------------------------------------------
await preview.locator('[data-colab-zoom="reset"]').click();
await settle(page);
await waitReady(page, 'item-b');
handle = await handleBox(page);
let at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
// 580 → 417 is 3 px from Large mobile (414): snaps.
await page.mouse.move(at.x, at.y);
await page.mouse.down();
await page.mouse.move(at.x - 80, at.y, { steps: 4 });
await page.mouse.move(at.x - 163, at.y, { steps: 4 });
await settle(page);
mid = await frameFacts(page, 'item-b');
check('within 8 screen px of a viewport the width snaps to it', mid.width === 414, mid.width);
check('the label names the viewport while snapped', mid.label === '414 pxLarge mobile', mid.label);
await page.mouse.up();
await settle(page, 1000);
check(
  'release at a snapped width saves that viewport by name',
  JSON.stringify(itemOf('item-b').viewport) === '{"name":"mobile2"}',
  itemOf('item-b'),
);
await preview.locator('[data-colab-item="item-b"] [data-colab-viewport-menu="item"]').click();
await settle(page);
check(
  'the viewport menu shows that viewport selected',
  (await preview.locator('[data-colab-viewport-option="mobile2"]').getAttribute('aria-checked')) === 'true',
);
await page.keyboard.press('Escape');
await settle(page);

// Alt: no snapping.
await waitReady(page, 'item-b');
handle = await handleBox(page);
at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
await page.mouse.move(at.x, at.y);
await page.mouse.down();
await page.keyboard.down('Alt');
await page.mouse.move(at.x + 1, at.y, { steps: 1 });
await page.mouse.move(at.x + 3, at.y, { steps: 2 });
await settle(page);
mid = await frameFacts(page, 'item-b');
check('with Alt held the width does not snap', mid.width === 417 && mid.label === '417 px', mid);
await page.mouse.up();
await page.keyboard.up('Alt');
await settle(page, 800);
check(
  'released with Alt, a custom width is saved',
  JSON.stringify(itemOf('item-b').viewport) === '{"width":417}',
  itemOf('item-b'),
);

// At 200% the snap distance is still 8 screen px: 3 px of width (6 screen px) snaps, 5 px (10) does not.
for (let i = 0; i < 4; i += 1) {
  await preview.locator('[data-colab-zoom="in"]').click();
  await settle(page, 100);
}
let zoom = Number(await preview.locator('[data-colab-zoom-level]').getAttribute('data-colab-zoom-level'));
check('at 200% zoom', zoom === 2, zoom);
handle = await handleBox(page);
at = { x: handle.x + handle.width / 2, y: handle.y + Math.min(handle.height / 2, 40) };
await page.mouse.move(at.x, at.y);
await page.mouse.down();
await page.mouse.move(at.x + 4, at.y, { steps: 2 }); // 417 + 2 = 419: 5 px from 414 = 10 screen px
await settle(page);
const far = await frameFacts(page, 'item-b');
await page.mouse.move(at.x - 10, at.y, { steps: 2 }); // 417 - 5 = 412: 2 px = 4 screen px
await settle(page);
const close = await frameFacts(page, 'item-b');
await page.keyboard.press('Escape');
await page.mouse.up();
await settle(page, 600);
check('at 200%, 10 screen px away does not snap', far.width === 419, far.width);
check('at 200%, 4 screen px away snaps', close.width === 414, close.width);
check(
  'Escape cancels a drag: nothing saved',
  JSON.stringify(itemOf('item-b').viewport) === '{"width":417}',
  itemOf('item-b'),
);

// --- Keyboard -----------------------------------------------------------------------------------------------
await preview.locator('[data-colab-zoom="reset"]').click();
await settle(page);
const slider = preview.locator('[data-colab-item="item-b"] [data-colab-width-handle]');
await slider.focus();
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await settle(page, 100);
let facts = await frameFacts(page, 'item-b');
check(
  'arrow keys step the width by 10 px, shown at once',
  facts.handle.now === 437 && facts.width === 437,
  facts.handle,
);
await settle(page, 1000);
check('saved once the keys stop', JSON.stringify(itemOf('item-b').viewport) === '{"width":437}', itemOf('item-b'));
await page.keyboard.press('Shift+ArrowLeft');
await settle(page, 1000);
check('Shift+arrow steps 50 px', JSON.stringify(itemOf('item-b').viewport) === '{"width":387}', itemOf('item-b'));
await page.keyboard.press('PageUp');
await settle(page, 100);
facts = await frameFacts(page, 'item-b');
check(
  'Page Up jumps to the next larger viewport, named',
  facts.handle.text === '414 pixels, Large mobile',
  facts.handle,
);
await page.keyboard.press('PageUp');
await settle(page, 1000);
check('… and saves it by name', JSON.stringify(itemOf('item-b').viewport) === '{"name":"tablet"}', itemOf('item-b'));
await page.keyboard.press('PageDown');
await settle(page, 1000);
check(
  'Page Down jumps to the next smaller viewport',
  JSON.stringify(itemOf('item-b').viewport) === '{"name":"mobile2"}',
  itemOf('item-b'),
);
check('the handle keeps focus', await slider.evaluate((el) => el === el.ownerDocument.activeElement));

// The width set on the canvas is the story's viewport in every view.
await preview.locator('[data-colab-view="rows"]').click();
await waitReady(page, 'item-b');
await settle(page, 500);
check('the width set on the canvas shows in Rows too', (await frameFacts(page, 'item-b')).width === 414);
await preview.locator('[data-colab-view="canvas"]').click();
await page.waitForFunction(() =>
  document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-canvas]'),
);
await settle(page, 500);
await handleBox(page);

// --- Default in the menu removes it ------------------------------------------------------------------------
await preview.locator('[data-colab-item="item-b"] [data-colab-viewport-menu="item"]').click();
await preview.locator('[data-colab-viewport-option="default"]').click();
await settle(page, 1000);
check(
  '"Default" in the viewport menu removes the per-story width',
  !('viewport' in itemOf('item-b')),
  itemOf('item-b'),
);
await waitReady(page, 'item-b');
check('and the story is back at the canvas default width', (await frameFacts(page, 'item-b')).width === 480);
check('no page errors', errors.length === 0, errors);
await browser.close();
done();
