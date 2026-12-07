// A story's height on the canvas: the height handle on its bottom edge, and the corner handle.
// - dragging the bottom edge at 100% zoom changes the story's body height by the drag, live, shows
//   the height under the handle, and on release SAVES it (the item's `height` in the file); the story
//   scrolls inside it; the height is still there after a reload;
// - the bottom edge snaps to another story's bottom edge (with a horizontal guide), and the height
//   to the story's own rendered height ("Fit"); Alt turns snapping off; Escape cancels;
// - released at the story's own height, the saved height is removed; so is it by a double-click;
// - the corner handle sets the width (temporary, not in the file) and the height (saved) in one drag.
// Run with `pnpm check:browser collection-canvas-height`.
import { writeFileSync } from 'node:fs';

import {
  boxInPage,
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  waitForCollection,
} from './collection-lib.mjs';

async function writeCanvas(items) {
  writeFileSync(
    COLLECTION_FILE,
    JSON.stringify(
      {
        schemaVersion: 3,
        id: 'collection',
        name: 'Collection',
        view: 'rows',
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

/** A story's iframe height, slider value, label, item box and any horizontal guides. */
const facts = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) => {
      const item = doc.querySelector(`[data-colab-item="${itemId}"]`);
      const iframe = item.querySelector('iframe[data-story-frame-iframe]');
      const handle = item.querySelector('[data-colab-height-handle]');
      return {
        height: iframe?.offsetHeight ?? null,
        width: iframe?.offsetWidth ?? null,
        now: Number(handle.getAttribute('aria-valuenow')),
        text: handle.getAttribute('aria-valuetext'),
        label: item.querySelector('[data-colab-height-label]')?.textContent ?? null,
        boxHeight: item.offsetHeight,
        guides: [...doc.querySelectorAll('[data-colab-snap-guide="y"]')].map((guide) =>
          Number(guide.getAttribute('data-colab-snap-position')),
        ),
        position: item.getAttribute('data-colab-position'),
      };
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

const settle = (page, ms = 300) => page.waitForTimeout(ms);
const savedHeight = (id) => readCollection().items.find((item) => item.id === id).height;

async function grabPoint(page, selector) {
  const box = await boxInPage(page, selector);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Presses at `selector`, moves by `dy` (and `dx`), and returns before releasing. */
async function press(page, selector, { dx = 0, dy }) {
  const at = await grabPoint(page, selector);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + dx / 2, at.y + dy / 2, { steps: 4 });
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 4 });
  await settle(page);
}

const EDGE = '[data-colab-item="item-h"] [data-colab-height-handle]';
const CORNER = '[data-colab-item="item-h"] [data-colab-corner-handle]';

// The header (short) on the left; the page (tall) to its right, tops aligned.
await writeCanvas([
  { id: 'item-h', storyId: 'example-header--logged-in', position: { x: 0, y: 0 } },
  { id: 'item-p', storyId: 'example-page--logged-out', position: { x: 600, y: 0 } },
]);
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 1000 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 2);
const preview = page.frameLocator('#storybook-preview-iframe');
await preview.locator('[data-colab-zoom="reset"]').click();
await waitReady(page, 'item-h');
await waitReady(page, 'item-p');
await settle(page, 800);

const start = await facts(page, 'item-h');
const natural = start.now;
check('the height handle is a slider at the story’s own height', start.height === natural, start);
check('… and says it fits the story', /fits the story/.test(start.text), start.text);
check('no height is saved to begin with', savedHeight('item-h') === undefined);

// --- Drag the bottom edge ----------------------------------------------------------------------------
await press(page, EDGE, { dy: 100 });
let mid = await facts(page, 'item-h');
check('mid-drag 100 screen px make the story 100 px taller', mid.height === natural + 100, [mid.height, natural]);
check('mid-drag the height shows under the handle', mid.label === `${natural + 100} px`, mid.label);
await page.mouse.up();
await settle(page, 1000);
check('on release the height is saved to the file', savedHeight('item-h') === natural + 100, savedHeight('item-h'));
check('… and the story keeps it', (await facts(page, 'item-h')).height === natural + 100);
check('the drag did not move the story', (await facts(page, 'item-h')).position === '0,0');

// --- Persists after a reload ---------------------------------------------------------------------------
await page.reload();
await waitForCollection(page, 2);
await waitReady(page, 'item-h');
await settle(page, 800);
const reloaded = await facts(page, 'item-h');
check('after a reload the story has its saved height', reloaded.height === natural + 100, reloaded);
check('… and the slider says it', reloaded.now === natural + 100 && reloaded.text === `${natural + 100} pixels`);
await preview.locator('[data-colab-zoom="reset"]').click();
await settle(page, 500);

// --- Snap to another story's bottom edge, and Alt ------------------------------------------------------
const page_ = await facts(page, 'item-p');
const own = await facts(page, 'item-h');
const extra = own.boxHeight - own.now;
const target = page_.boxHeight - extra; // the height that lines the bottoms up
const off = target - own.now + 4; // 4 px past the edge: in range
await press(page, EDGE, { dy: off });
mid = await facts(page, 'item-h');
check('within 8 screen px the bottom edge snaps to the other story’s', mid.height === target, [mid.height, target]);
check('… with a horizontal guide on it', mid.guides.includes(page_.boxHeight), mid.guides);
await page.keyboard.down('Alt');
await settle(page);
mid = await facts(page, 'item-h');
check('Alt turns snapping off mid-drag', mid.height === target + 4 && mid.guides.length === 0, mid);
await page.keyboard.up('Alt');
await settle(page);
check('releasing Alt snaps again', (await facts(page, 'item-h')).height === target);
await page.keyboard.press('Escape');
await page.mouse.up();
await settle(page, 800);
check('Escape cancels: the height is as saved', (await facts(page, 'item-h')).height === natural + 100);
check('… and the file is unchanged', savedHeight('item-h') === natural + 100);

// --- Fit: back to the story's own height ---------------------------------------------------------------
await press(page, EDGE, { dy: -97 });
mid = await facts(page, 'item-h');
check('near the story’s own height it snaps to it, labelled Fit', mid.height === natural && /Fit/.test(mid.label), mid);
await page.mouse.up();
await settle(page, 1000);
check('released at Fit, no height is saved', savedHeight('item-h') === undefined, savedHeight('item-h'));

// --- Corner: width (temporary) and height (saved) ------------------------------------------------------
const before = await facts(page, 'item-h');
await press(page, CORNER, { dx: 60, dy: 50 });
mid = await facts(page, 'item-h');
check('the corner drag changes width and height', mid.width === before.width + 60 && mid.height === natural + 50, mid);
await page.mouse.up();
await settle(page, 1000);
check('… the height is saved', savedHeight('item-h') === natural + 50, savedHeight('item-h'));
check(
  '… the width is temporary (not saved)',
  readCollection().items.find((item) => item.id === 'item-h').viewport === undefined,
);

// --- Double-click: back to fit -------------------------------------------------------------------------
await page.mouse.dblclick(...Object.values(await grabPoint(page, EDGE)));
await settle(page, 1000);
check('double-click removes the saved height', savedHeight('item-h') === undefined);
check('… and the story fits its content again', (await facts(page, 'item-h')).height === natural);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
