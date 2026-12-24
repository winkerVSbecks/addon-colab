// Undo and redo of canvas layout changes (src/collection-page/collection/undo-history.ts and
// layout-undo.ts, wired in CollectionPage.tsx), against the real collection server:
// - arrow-key steps of a story are one undo step; undo puts its saved position back;
// - a drag of a story's bottom edge (a saved height) is undone, and redone;
// - two quick drags of the same edge, one right after the other, are two undo steps;
// - a corner drag (temporary width and saved height) is ONE undo step: one undo puts back both;
// - "Apply to all stories" and the moves its reflow makes (#48) are one undo step: one undo puts back
//   the viewport and every position the reflow saved; redo puts both back again;
// - Cmd/Ctrl+Z while typing in a comment box is the box's own, and changes no layout.
// Run with `pnpm check:browser undo`.
import { writeFileSync } from 'node:fs';

import {
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  offScreenWaiting,
  readCollection,
  STORIES,
  waitForCollection,
  waitForOnScreenReady,
} from './collection-lib.mjs';

const GAP = 40;
const ids = ['item-0', 'item-1', 'item-2'];
const start = ids.map((id, index) => ({ x: index * (482 + GAP), y: 0 }));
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
        position: start[index],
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

const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';
const savedOf = (id) => readCollection().items.find((item) => item.id === id);
const boxes = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((item) => {
        const [x, y] = item.getAttribute('data-colab-position').split(',').map(Number);
        const marker = item.querySelector('[data-colab-temporary-width]');
        return [
          item.getAttribute('data-colab-item'),
          {
            x,
            y,
            width: item.offsetWidth,
            height: item.offsetHeight,
            temporary: marker ? Number(marker.getAttribute('data-colab-temporary-width')) : null,
          },
        ];
      }),
    );
  });
/** Every story on screen has rendered (#65: since #63 one off screen never loads, so not every story). */
const allReady = () => waitForOnScreenReady(page);
/** Waits until the file satisfies `test` (the store has the undone or redone layout). */
async function fileHas(test, timeout = 8000) {
  const started = Date.now();
  while (!test(readCollection())) {
    if (Date.now() - started > timeout) return false;
    await page.waitForTimeout(100);
  }
  return true;
}
const noticeText = () =>
  preview
    .locator('[data-colab-notice]')
    .textContent({ timeout: 3000 })
    .catch(() => '');
/** Presses the centre of `selector`, moves by `dx`/`dy`, and lets go (after `hold`, then waits `settle`). */
async function drag(selector, { dx = 0, dy = 0, hold = 300, settle = 800 }) {
  const target = preview.locator(selector);
  await target.hover();
  const box = await target.boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + dx / 2, at.y + dy / 2, { steps: 5 });
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 5 });
  await page.waitForTimeout(hold);
  await page.mouse.up();
  await page.waitForTimeout(settle);
}

await preview.locator('[data-colab-zoom="reset"]').click();
await allReady();
await page.waitForTimeout(500);

// --- Arrow-key steps -----------------------------------------------------------------------------
const grip = preview.locator('[data-colab-item="item-0"] [data-colab-item-grip]');
await grip.focus();
await page.keyboard.press('ArrowRight');
await page.keyboard.press('Shift+ArrowDown');
check(
  'arrow keys move a story and save it',
  await fileHas(() => savedOf('item-0').position.x === 10 && savedOf('item-0').position.y === 50),
  savedOf('item-0'),
);
await page.keyboard.press(UNDO);
check(
  'one undo puts back where it was before both steps, in the file and on the page',
  (await fileHas(() => savedOf('item-0').position.x === 0 && savedOf('item-0').position.y === 0)) &&
    (await boxes())['item-0'].x === 0,
  { saved: savedOf('item-0'), shown: (await boxes())['item-0'] },
);
check('… and says what it undid', /Undid: Move/.test(await noticeText()), await noticeText());

// --- Bottom edge (saved height) ------------------------------------------------------------------
const before1 = await boxes();
await drag('[data-colab-item="item-1"] [data-colab-height-handle]', { dy: 233 });
const tall = savedOf('item-1').height;
check('a bottom-edge drag saves a height', typeof tall === 'number', savedOf('item-1'));
await page.keyboard.press(UNDO);
check(
  'undo removes the saved height, and the story is back to its height',
  (await fileHas(() => savedOf('item-1').height === undefined)) &&
    Math.abs((await boxes())['item-1'].height - before1['item-1'].height) <= 1,
  { saved: savedOf('item-1'), shown: (await boxes())['item-1'], before: before1['item-1'] },
);
await page.keyboard.press(REDO);
check('redo saves the height again', await fileHas(() => savedOf('item-1').height === tall), savedOf('item-1'));
await page.keyboard.press(UNDO);
check(
  '… and undo right after the redo removes it again',
  await fileHas(() => savedOf('item-1').height === undefined),
  savedOf('item-1'),
);

// Two separate drags well within a second of each other: each is its own step.
const quick = Date.now();
await drag('[data-colab-item="item-1"] [data-colab-height-handle]', { dy: 120, hold: 50, settle: 50 });
await drag('[data-colab-item="item-1"] [data-colab-height-handle]', { dy: 90, hold: 50, settle: 50 });
const quickMs = Date.now() - quick;
await fileHas(() => typeof savedOf('item-1').height === 'number');
await page.waitForTimeout(400);
const second = savedOf('item-1').height;
await page.keyboard.press(UNDO);
await fileHas(() => savedOf('item-1').height !== second);
const first = savedOf('item-1').height;
check(
  "two quick height drags: one undo puts back the first drag's height, not the original",
  typeof first === 'number' && typeof second === 'number' && first < second && quickMs < 1000,
  { first, second, quickMs },
);
await page.keyboard.press(UNDO);
check(
  '… and a second undo removes the saved height',
  await fileHas(() => savedOf('item-1').height === undefined),
  savedOf('item-1'),
);

// --- Corner (temporary width and saved height): one step -----------------------------------------
const before2 = (await boxes())['item-2'];
await drag('[data-colab-item="item-2"] [data-colab-corner-handle]', { dx: 77, dy: 177 });
const cornered = (await boxes())['item-2'];
const cornerHeight = savedOf('item-2').height;
check(
  'a corner drag sets a temporary width and saves a height',
  cornered.temporary !== null && typeof savedOf('item-2').height === 'number',
  { shown: cornered, saved: savedOf('item-2') },
);
await page.keyboard.press(UNDO);
await fileHas(() => savedOf('item-2').height === undefined);
await page.waitForTimeout(500);
const uncornered = (await boxes())['item-2'];
check(
  'ONE undo puts back both its width and its height',
  uncornered.temporary === null &&
    savedOf('item-2').height === undefined &&
    Math.abs(uncornered.width - before2.width) <= 1 &&
    Math.abs(uncornered.height - before2.height) <= 1,
  { before: before2, now: uncornered, saved: savedOf('item-2') },
);
check(
  '… and it did not undo the move undone before it (that stays undone; the height undo was separate)',
  savedOf('item-0').position.x === 0 && savedOf('item-1').height === undefined,
  readCollection().items,
);
await page.keyboard.press(REDO);
await fileHas(() => typeof savedOf('item-2').height === 'number');
await page.waitForTimeout(300);
const recornered = (await boxes())['item-2'];
check(
  'ONE redo puts back both',
  recornered.temporary === cornered.temporary && savedOf('item-2').height === cornerHeight,
  recornered,
);
await page.keyboard.press(UNDO);
await fileHas(() => savedOf('item-2').height === undefined);
await page.waitForTimeout(500);

// --- Apply to all stories and its reflow: one step -----------------------------------------------
const positions = () => Object.fromEntries(readCollection().items.map((item) => [item.id, item.position]));
const startPositions = positions();
const openMenu = async (itemId) => {
  await preview.locator(`[data-colab-item="${itemId}"] [data-colab-viewport-menu="item"]`).focus();
  await page.keyboard.press('Enter');
};
// First one story at Tablet (its own reflow), then Tablet for every story.
await openMenu('item-0');
await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-option="tablet"]').click();
await page.waitForTimeout(1500);
await allReady();
await page.waitForTimeout(1000);
const afterOne = positions();
check(
  'a story given Tablet pushed the others right (its reflow)',
  afterOne['item-1'].x > startPositions['item-1'].x && savedOf('item-0').viewport?.name === 'tablet',
  afterOne,
);
// From the Tablet story's menu, so Tablet is what reaches every story.
await openMenu('item-0');
await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-apply-all]').click();
await page.waitForTimeout(1500);
const offScreen = await allReady();
await page.waitForTimeout(1200);
check(
  '… the stories it moved off screen are only waiting to load, none failed',
  offScreenWaiting(offScreen),
  offScreen,
);
const reflowed = positions();
const reflowedShown = await boxes();
check(
  '"Apply to all stories" makes every story Tablet, and its reflow moves and saves the stories',
  readCollection().viewport?.name === 'tablet' &&
    Object.values(reflowedShown).every((box) => box.width === 836) &&
    reflowed['item-2'].x > afterOne['item-2'].x,
  { reflowed, viewport: readCollection().viewport },
);

const samePositions = (file, expected) =>
  ids.every((id) => {
    const item = file.items.find((entry) => entry.id === id);
    return item.position?.x === expected[id].x && item.position?.y === expected[id].y;
  });
// Focus back on the page (the menu is closed), then ONE undo.
await preview.locator('[data-colab-item="item-1"] [data-colab-item-grip]').focus();
await page.keyboard.press(UNDO);
const undone = await fileHas(
  (file) =>
    file.viewport === undefined &&
    file.items.find((item) => item.id === 'item-0').viewport?.name === 'tablet' &&
    samePositions(file, afterOne),
);
await page.waitForTimeout(1500);
await allReady();
await page.waitForTimeout(800);
const undoneShown = await boxes();
check(
  'ONE undo of "Apply to all stories" puts back the viewports and every position its reflow moved',
  undone && ids.every((id) => undoneShown[id].x === afterOne[id].x && undoneShown[id].y === afterOne[id].y),
  { file: readCollection(), shown: undoneShown, expected: afterOne },
);
check(
  '… the stories are back at their widths, and nothing moved them again',
  undoneShown['item-0'].width === 836 &&
    undoneShown['item-1'].width === 482 &&
    samePositions(readCollection(), afterOne),
  undoneShown,
);
await page.keyboard.press(REDO);
const redone = await fileHas(
  (file) =>
    file.viewport?.name === 'tablet' &&
    file.items.every((item) => item.viewport === undefined) &&
    samePositions(file, reflowed),
);
await page.waitForTimeout(1500);
await allReady();
await page.waitForTimeout(800);
const redoneShown = await boxes();
check(
  'ONE redo puts back the viewport and the reflowed positions',
  redone && ids.every((id) => redoneShown[id].x === reflowed[id].x && redoneShown[id].width === 836),
  { file: readCollection(), shown: redoneShown, expected: reflowed },
);

// --- Typing ---------------------------------------------------------------------------------------
// Cmd/Ctrl+Z in a comment box belongs to the box: no layout change is undone.
const fileBefore = JSON.stringify(readCollection().items);
await preview.locator('[data-colab-comments-toggle]').press('c');
const layer = await preview.locator('[data-colab-item="item-0"] [data-colab-comment-layer]').boundingBox();
// Its right end: the canvas may be panned so its left end is under Storybook's sidebar.
const point = { x: layer.x + layer.width - 40, y: layer.y + Math.min(30, layer.height / 2) };
await page.mouse.move(point.x, point.y);
await page.waitForTimeout(150);
await page.mouse.click(point.x, point.y);
const composer = preview.locator('[data-colab-composer="thread"]');
await composer.waitFor({ timeout: 5000 }).catch(async (error) => {
  await page.screenshot({ path: `${process.env.OUT ?? '.'}/undo-typing.png` });
  console.log(
    'layer',
    layer,
    'mode',
    await preview.locator('[data-colab-comments-toggle]').getAttribute('aria-checked'),
  );
  throw error;
});
await composer.fill('Typing here');
await page.keyboard.press(UNDO);
await page.waitForTimeout(1000);
check(
  'Cmd/Ctrl+Z while typing in a comment box undoes no layout change',
  JSON.stringify(readCollection().items) === fileBefore && readCollection().viewport?.name === 'tablet',
  readCollection().items,
);
await page.keyboard.press('Escape');

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
