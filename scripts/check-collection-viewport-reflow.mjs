// Stories move out of each other's way when a viewport changes their widths
// (src/collection-page/canvas/reflow.ts, wired in src/collection-page/collection/CollectionPage.tsx):
// - placed side by side 40px apart, a story given Tablet in its own menu pushes the stories on its
//   right along, keeping the gap; none overlap;
// - "Apply to all stories" then makes every story Tablet: the row moves right, still in order, still
//   40px apart, the stories' tops unchanged, and none overlap once they have reloaded;
// - the new positions are saved in the file, as shown;
// - resizing a story by hand straight after (width handle drag or keys) moves no other story and saves
//   no position;
// - nor does a drag of the bottom edge or the corner (#45), mid-drag or after; a viewport chosen
//   afterwards reflows from the story's resized height.
// Run with `pnpm check:browser viewport-reflow`.
import { writeFileSync } from 'node:fs';

import {
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  STORIES,
  waitForCollection,
} from './collection-lib.mjs';

const GAP = 40;
const ids = ['item-0', 'item-1', 'item-2'];
writeFileSync(
  COLLECTION_FILE,
  JSON.stringify(
    {
      schemaVersion: 3,
      id: 'collection',
      name: 'Collection',
      view: 'grid',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      items: ids.map((id, index) => ({
        id,
        storyId: [STORIES[0], STORIES[3], STORIES[5]][index],
        position: { x: index * (482 + GAP), y: 0 },
      })),
      threads: [],
    },
    null,
    2,
  ) + '\n',
);
await new Promise((resolve) => setTimeout(resolve, 600));

const { browser, page, errors } = await launch({ dpr: 1, width: 1600, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, ids.length);
const preview = page.frameLocator('#storybook-preview-iframe');

/** Every story's box on the canvas (world px): its drawn position and its layout size. */
const boxes = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return [...doc.querySelectorAll('[data-colab-item]')]
      .map((item) => {
        const [x, y] = item.getAttribute('data-colab-position').split(',').map(Number);
        return { id: item.getAttribute('data-colab-item'), x, y, width: item.offsetWidth, height: item.offsetHeight };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  });
const overlapping = (list) =>
  list.flatMap((a, i) =>
    list
      .slice(i + 1)
      .filter((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
      .map((b) => `${a.id}/${b.id}`),
  );
const gaps = (list) => list.slice(1).map((box, index) => box.x - (list[index].x + list[index].width));
const allReady = () =>
  page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return [...doc.querySelectorAll('[data-story-frame]')].every(
        (frame) => frame.getAttribute('data-story-frame-status') === 'ready',
      );
    },
    undefined,
    { timeout: 30000 },
  );
const openMenu = async (itemId) => {
  // From the keyboard: a frame that just grew may cover the next story's header for a moment.
  await preview.locator(`[data-colab-item="${itemId}"] [data-colab-viewport-menu="item"]`).focus();
  await page.keyboard.press('Enter');
};

await allReady();
const start = await boxes();
check(
  'the stories start side by side, 40px apart, not overlapping',
  overlapping(start).length === 0 && gaps(start).every((gap) => gap === GAP),
  start,
);

// One story at Tablet.
await openMenu('item-0');
await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-option="tablet"]').click();
await page.waitForTimeout(1500);
await allReady();
await page.waitForTimeout(500);
const one = await boxes();
check('a story given Tablet is 836px wide', one[0].width === 836, one[0]);
check(
  '… and the stories on its right moved along, 40px apart, none overlapping',
  overlapping(one).length === 0 && gaps(one).every((gap) => gap === GAP),
  one,
);
check(
  '… on the same row',
  one.every((box) => box.y === 0),
  one,
);

// Every story at Tablet.
await openMenu('item-0');
await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-apply-all]').click();
await page.waitForTimeout(1500);
await allReady();
await page.waitForTimeout(1000);
const all = await boxes();
check(
  '"Apply to all stories" makes every story 836px wide',
  all.every((box) => box.width === 836),
  all,
);
check('… and no story overlaps another', overlapping(all).length === 0, all);
check(
  '… the row kept its order, its gaps and its tops',
  gaps(all).every((gap) => gap === GAP) && all.every((box) => box.y === 0),
  all,
);
const saved = readCollection().items;
check(
  '… and the positions are saved as shown',
  all.every((box) => {
    const item = saved.find((entry) => entry.id === box.id);
    return item?.position?.x === box.x && item.position.y === box.y;
  }),
  saved.map((item) => ({ id: item.id, position: item.position })),
);

// Resizing a story by hand straight after (inside the reflow's time) leaves the others where they are:
// a temporary width is the person's own, and is never saved.
const handle = preview.locator('[data-colab-item="item-0"] [data-colab-width-handle]');
await handle.focus();
await page.waitForTimeout(200);
const grip = await handle.boundingBox();
const grab = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
const savedBefore = JSON.stringify(readCollection().items.map((item) => item.position));
await page.mouse.move(grab.x, grab.y);
await page.mouse.down();
await page.mouse.move(grab.x + 60, grab.y, { steps: 6 });
await page.mouse.move(grab.x + 120, grab.y, { steps: 6 });
await page.waitForTimeout(600);
const midDrag = await boxes();
check(
  'mid-drag of a width handle, the story is wider and the others have not moved',
  midDrag[0].width > 836 && midDrag.slice(1).every((box, index) => box.x === all[index + 1].x && box.y === 0),
  midDrag,
);
await page.mouse.up();
await page.waitForTimeout(1000);
const afterDrag = await boxes();
check(
  '… nor after it',
  afterDrag.slice(1).every((box, index) => box.x === all[index + 1].x && box.y === 0),
  afterDrag,
);
await handle.focus();
await page.keyboard.press('PageUp');
await page.waitForTimeout(1000);
const afterKeys = await boxes();
check(
  "… nor after the handle's keys",
  afterKeys.slice(1).every((box, index) => box.x === all[index + 1].x && box.y === 0),
  afterKeys,
);
check(
  '… and no position was saved',
  JSON.stringify(readCollection().items.map((item) => item.position)) === savedBefore,
  readCollection().items,
);

// --- Height and corner handles (#45) -------------------------------------------------------------------
// A above B, 40px apart. Dragging A's bottom edge (a saved height) moves nothing else, mid-drag or after,
// even though A now overlaps B. Choosing a viewport for A then reflows from A's resized height: B goes
// below it. A corner drag straight after moves nothing else either.
writeFileSync(
  COLLECTION_FILE,
  JSON.stringify(
    {
      schemaVersion: 3,
      id: 'collection',
      name: 'Collection',
      view: 'grid',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      items: [
        { id: 'item-a', storyId: STORIES[0], position: { x: 0, y: 0 } },
        { id: 'item-b', storyId: STORIES[3], position: { x: 0, y: 200 } },
      ],
      threads: [],
    },
    null,
    2,
  ) + '\n',
);
await page.waitForFunction(
  () =>
    !!document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-item="item-b"]'),
  undefined,
  { timeout: 20000 },
);
await preview.locator('[data-colab-zoom="reset"]').click();
await allReady();
await page.waitForTimeout(800);
const byId = async () => Object.fromEntries((await boxes()).map((box) => [box.id, box]));
const savedOf = (id) => readCollection().items.find((item) => item.id === id);
const pair = await byId();
const bStart = { x: pair['item-b'].x, y: pair['item-b'].y };

/** Presses the centre of `selector` (in the collection page), moves by `dx`/`dy`, and stays pressed. */
async function press(selector, { dx = 0, dy }) {
  const target = preview.locator(selector);
  await target.hover();
  const box = await target.boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + dx / 2, at.y + dy / 2, { steps: 5 });
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 5 });
  await page.waitForTimeout(500);
}
const bStill = (now) => now['item-b'].x === bStart.x && now['item-b'].y === bStart.y;

await press('[data-colab-item="item-a"] [data-colab-height-handle]', { dy: 233 });
const midHeight = await byId();
check(
  'mid-drag of a bottom edge, the story is taller and the one below has not moved',
  midHeight['item-a'].height > pair['item-a'].height + 150 && bStill(midHeight),
  midHeight,
);
await page.mouse.up();
await page.waitForTimeout(1000);
const afterHeight = await byId();
const tallA = afterHeight['item-a'];
const savedHeightA = savedOf('item-a').height;
check(
  '… nor after it; the height is saved and no position is',
  bStill(afterHeight) && typeof savedOf('item-a').height === 'number' && savedOf('item-b').position.y === bStart.y,
  { afterHeight, items: readCollection().items },
);

// A viewport for A: the reflow starts from A's resized height, so B goes below it.
await openMenu('item-a');
await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-option="mobile2"]').click();
await page.waitForTimeout(1500);
await allReady();
await page.waitForTimeout(1000);
const reflowed = await byId();
check(
  'a viewport chosen afterwards reflows from the resized height: the story below goes below it',
  reflowed['item-a'].height === tallA.height &&
    reflowed['item-b'].y >= reflowed['item-a'].y + reflowed['item-a'].height &&
    overlapping(Object.values(reflowed)).length === 0,
  reflowed,
);
check('… and keeps its saved height', savedOf('item-a').height === savedHeightA, savedOf('item-a'));
check('… and the new position is saved', savedOf('item-b').position.y === reflowed['item-b'].y, savedOf('item-b'));

// A corner drag inside the reflow's time moves nothing else.
const bAfter = { x: reflowed['item-b'].x, y: reflowed['item-b'].y };
await press('[data-colab-item="item-a"] [data-colab-corner-handle]', { dx: 77, dy: 177 });
const midCorner = await byId();
const stays = (now) => now['item-b'].x === bAfter.x && now['item-b'].y === bAfter.y;
check(
  'mid-drag of a corner, the story is larger and the other has not moved',
  midCorner['item-a'].height > reflowed['item-a'].height + 100 && stays(midCorner),
  midCorner,
);
await page.mouse.up();
await page.waitForTimeout(1000);
check('… nor after it', stays(await byId()) && savedOf('item-b').position.y === bAfter.y, {
  now: await byId(),
  items: readCollection().items,
});

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
