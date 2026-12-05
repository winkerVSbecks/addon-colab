// Every collection is a canvas, and Grid, Rows and Columns are Arrange actions
// (src/collection-page/collection/ArrangeMenu.tsx, CollectionPage.tsx):
// - every collection opens on the canvas, at full size (no scaled cards, no non-canvas view); the
//   toolbar shows the collection description; no Chrome-version gate;
// - a version 3 file saved as Grid, Rows or Columns with no positions opens in that arrangement,
//   without overlaps, and opening writes nothing; a file with positions keeps them;
// - the Arrange menu: a menu (not a dialog) of Grid, Rows and Columns, none checked; ArrowDown, Enter
//   and Space open it on Grid, the arrow keys and Home/End move, Escape closes it with nothing written
//   and focus back on the button; choosing an arrangement saves it and removes every position in one
//   write, and zooms to fit (every story in view);
// - Arrange keeps the current reading order (top to bottom, left to right, as placed on the canvas):
//   the list is reordered to it in the same write, and arranging again changes nothing;
// - a story dragged after arranging moves alone: the first move saves every other story where it is shown;
// - a file from an older version (version 2) does not open and is not rewritten;
// - an empty collection explains how to add stories, on the canvas, with Arrange disabled;
// - light and dark screenshots.
// Run with `pnpm check:browser collection-arrange`.
import { readFileSync, writeFileSync } from 'node:fs';

import {
  boxInPage,
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  waitForCollection,
  writeCollection,
} from './collection-lib.mjs';

const OUT = process.env.OUT ?? '.';
const NOTE = 'Avatar spacing looks off next to the new logo, and the menu wraps too early at tablet widths.';
const DESCRIPTION = 'Header and page states to review before the navigation change ships.';
/** `STORY_WIDTH` in collection-layout.ts plus the frame body's 1px border on each side. */
const STORY = 482;

/** Rewrites the test collection file as it is, with `change` applied. */
async function rewrite(change) {
  writeFileSync(COLLECTION_FILE, JSON.stringify(change(readCollection()), null, 2) + '\n');
  await new Promise((resolve) => setTimeout(resolve, 600));
}

await writeCollection({ view: 'grid', notes: { 1: NOTE }, description: DESCRIPTION });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 4);
const preview = page.frameLocator('#storybook-preview-iframe');

const inPage = (fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return new Function('doc', 'arg', `return (${source})(doc, arg)`)(doc, value);
    },
    [fn.toString(), arg],
  );

/** The page: its arrangement, the canvas area, and each story's position (world) and drawn box (client px). */
const layout = () =>
  inPage((doc) => {
    const canvas = doc.querySelector('[data-colab-canvas]');
    return {
      arrangement: doc.querySelector('[data-colab-collection]')?.getAttribute('data-colab-collection-arrangement'),
      canvas: !!canvas,
      scrollers: doc.querySelectorAll('[data-colab-collection-scroller]').length,
      area: canvas?.getBoundingClientRect().toJSON(),
      zoom: Number(doc.querySelector('[data-colab-zoom-level]')?.getAttribute('data-colab-zoom-level')),
      items: [...doc.querySelectorAll('[data-colab-item]')].map((item) => {
        const r = item.getBoundingClientRect();
        const [x, y] = item.getAttribute('data-colab-position').split(',').map(Number);
        return {
          id: item.getAttribute('data-colab-item'),
          x,
          y,
          width: item.offsetWidth,
          height: item.offsetHeight,
          scaled: !!item.querySelector('[data-status] > [style*="scale("]'),
          box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        };
      }),
    };
  });

const overlaps = (items) =>
  items.some((a, i) =>
    items.some(
      (b, j) => j > i && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height,
    ),
  );
const inView = (state) =>
  state.items.every(
    (item) =>
      item.box.left >= state.area.left - 1 &&
      item.box.right <= state.area.right + 1 &&
      item.box.top >= state.area.top - 1 &&
      item.box.bottom <= state.area.bottom + 1,
  );
const settle = () => page.waitForTimeout(1500);

// --- Opening a Grid file -------------------------------------------------------------------------
const description = await inPage((doc) => {
  const element = doc.querySelector('[data-colab-collection-description]');
  return element && { text: element.textContent, title: element.getAttribute('title') };
});
check(
  'the toolbar shows the collection description (in full in its tooltip)',
  description?.text === DESCRIPTION && description.title === DESCRIPTION,
  description,
);
check('no "Chrome 157" gate on the page', !(await inPage((doc) => doc.body.textContent.includes('Chrome 157'))));
await settle();
const opened = readFileSync(COLLECTION_FILE, 'utf8');
let state = await layout();
check('the collection opens on the canvas; there is no other view', state.canvas && state.scrollers === 1, state);
check("it is laid out in the file's arrangement (grid)", state.arrangement === 'grid', state.arrangement);
check(
  'stories are full size: 480px wide plus the border, never scaled into cards',
  state.items.every((item) => item.width === STORY && !item.scaled),
  state.items.map((item) => [item.width, item.scaled]),
);
check(
  'grid: stories wrap into rows, side by side, without overlapping',
  state.items[0].y === state.items[1].y && state.items[1].x > state.items[0].x && !overlaps(state.items),
  state.items,
);
const noted = await inPage(
  (doc) => doc.querySelector('[data-colab-item="item-1"] [data-story-frame-note]')?.textContent,
);
check('a story shows its whole note', noted === NOTE, noted);
await page.screenshot({ path: `${OUT}/collection-arrange-grid.png` });

// --- Files saved as Rows or Columns, and with positions --------------------------------------------
await rewrite((file) => ({ ...file, view: 'rows' }));
await page.reload();
await waitForCollection(page, 4);
await settle();
state = await layout();
check(
  'a file saved as Rows opens with one story under the other, left edges aligned',
  state.arrangement === 'rows' &&
    new Set(state.items.map((item) => item.x)).size === 1 &&
    state.items.every((item, i) => i === 0 || item.y >= state.items[i - 1].y + state.items[i - 1].height) &&
    !overlaps(state.items),
  state.items,
);
const button = state.items.find((item) => item.id === 'item-0');
const pageStory = state.items.find((item) => item.id === 'item-2');
check('… each as tall as its story (a button is shorter than a page)', pageStory.height > button.height * 2, {
  button: button.height,
  page: pageStory.height,
});
await rewrite((file) => ({ ...file, view: 'columns' }));
await page.reload();
await waitForCollection(page, 4);
await settle();
state = await layout();
check(
  'a file saved as Columns opens with the stories side by side, tops aligned',
  state.arrangement === 'columns' &&
    new Set(state.items.map((item) => item.y)).size === 1 &&
    state.items.every((item, i) => i === 0 || item.x >= state.items[i - 1].x + state.items[i - 1].width) &&
    !overlaps(state.items),
  state.items,
);
check(
  'opening files writes nothing',
  readCollection().items.every((item) => !item.position),
);
check(
  '… not even the first one',
  JSON.parse(opened).items.every((item) => !item.position),
);

const placed = {
  'item-0': { x: 900, y: 40 },
  'item-1': { x: -300, y: 600 },
  'item-2': { x: 0, y: 0 },
  'item-3': { x: 1500, y: 900 },
};
await rewrite((file) => ({
  ...file,
  view: 'rows',
  items: file.items.map((item) => ({ ...item, position: placed[item.id] })),
}));
await page.reload();
await waitForCollection(page, 4);
await settle();
state = await layout();
check(
  'a file with positions keeps them, whatever its arrangement',
  state.items.every((item) => item.x === placed[item.id].x && item.y === placed[item.id].y),
  state.items.map((item) => [item.id, item.x, item.y]),
);

// --- The Arrange menu ------------------------------------------------------------------------------
const menuButton = preview.locator('[data-colab-arrange-menu]');
const menuState = () =>
  inPage((doc) => ({
    open: !!doc.querySelector('[data-colab-arrange-panel]'),
    items: [...doc.querySelectorAll('[data-colab-arrange-panel] [role="menuitem"]')].map((el) =>
      el.getAttribute('data-colab-arrange'),
    ),
    checked: doc.querySelectorAll('[data-colab-arrange-panel] [aria-checked]').length,
    focused:
      doc.activeElement?.getAttribute('data-colab-arrange') ??
      (doc.activeElement?.hasAttribute('data-colab-arrange-menu') ? 'button' : null),
    button: doc.querySelector('[data-colab-arrange-menu]')?.getAttribute('aria-label'),
    haspopup: doc.querySelector('[data-colab-arrange-menu]')?.getAttribute('aria-haspopup'),
    viewportHaspopup: doc.querySelector('[data-colab-viewport-menu="item"]')?.getAttribute('aria-haspopup'),
  }));
let menu = await menuState();
check(
  "the Arrange button says it opens a menu; a story's viewport menu (menus + width form) a dialog",
  menu.button === 'Arrange stories' && menu.haspopup === 'menu' && menu.viewportHaspopup === 'dialog',
  menu,
);
const before = readFileSync(COLLECTION_FILE, 'utf8');
await menuButton.focus();
await page.keyboard.press('ArrowDown');
await preview.locator('[data-colab-arrange-panel]').waitFor();
await page.waitForTimeout(200);
menu = await menuState();
check(
  'ArrowDown opens a menu of Grid, Rows and Columns, none checked, Grid focused',
  menu.open && menu.items.join() === 'grid,rows,columns' && menu.checked === 0 && menu.focused === 'grid',
  menu,
);
await page.keyboard.press('ArrowDown');
check('ArrowDown moves to Rows', (await menuState()).focused === 'rows', await menuState());
await page.keyboard.press('ArrowUp');
await page.keyboard.press('ArrowUp');
check('ArrowUp wraps round to Columns', (await menuState()).focused === 'columns', await menuState());
await page.keyboard.press('Home');
check('Home moves to Grid', (await menuState()).focused === 'grid', await menuState());
await page.keyboard.press('End');
check('End moves to Columns', (await menuState()).focused === 'columns', await menuState());
await page.keyboard.press('Escape');
await preview.locator('[data-colab-arrange-panel]').waitFor({ state: 'detached' });
await page.waitForTimeout(200);
menu = await menuState();
check(
  'Escape closes the menu, writes nothing, and focus returns to the button',
  !menu.open && menu.focused === 'button' && readFileSync(COLLECTION_FILE, 'utf8') === before,
  menu,
);

// The stories are placed out of list order (reading order: item-2, item-0, item-1, item-3), so
// Columns must reorder the list to that reading order.
const placedOrder = ['item-2', 'item-0', 'item-1', 'item-3'];
// Zoom in first, so the fit after arranging is visible.
await preview.locator('[data-colab-zoom="in"]').click();
await preview.locator('[data-colab-zoom="in"]').click();
await menuButton.focus();
await page.keyboard.press('Enter');
await preview.locator('[data-colab-arrange-panel]').waitFor();
await page.waitForTimeout(200);
await page.keyboard.press('End');
await page.keyboard.press('Enter');
await preview.locator('[data-colab-arrange-panel]').waitFor({ state: 'detached' });
await page.waitForTimeout(1000);
let file = readCollection();
check(
  'Enter on the button opens the menu; choosing Columns saves "columns" and removes every position',
  file.view === 'columns' && file.items.every((item) => !('position' in item)),
  file,
);
check('… in one write', new Date(file.updatedAt) > new Date(JSON.parse(before).updatedAt));
check(
  '… with the list reordered to the reading order the stories had on the canvas',
  file.items.map((item) => item.id).join() === placedOrder.join(),
  file.items.map((item) => item.id),
);
await settle();
state = await layout();
check(
  'the stories are side by side, tops aligned, without overlapping',
  new Set(state.items.map((item) => item.y)).size === 1 && !overlaps(state.items),
  state.items,
);
check(
  '… left to right in that reading order',
  [...state.items]
    .sort((a, b) => a.x - b.x)
    .map((item) => item.id)
    .join() === placedOrder.join(),
  state.items.map((item) => [item.id, item.x]),
);
check('… and zoomed to fit: every story is in view, at most 100%', inView(state) && state.zoom <= 1, state);
check(
  'the menu is an action: Arrange keeps its name and is not a mode',
  (await menuState()).button === 'Arrange stories',
);
await page.screenshot({ path: `${OUT}/collection-arrange-columns.png` });

await menuButton.focus();
await page.keyboard.press(' ');
await preview.locator('[data-colab-arrange-panel]').waitFor();
await page.waitForTimeout(200);
check('Space on the button opens the menu on Grid', (await menuState()).focused === 'grid', await menuState());
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await preview.locator('[data-colab-arrange-panel]').waitFor({ state: 'detached' });
await page.waitForTimeout(1000);
await settle();
state = await layout();
check(
  'Rows: one story under the other, saved as "rows", in view',
  readCollection().view === 'rows' && new Set(state.items.map((item) => item.x)).size === 1 && inView(state),
  state.items,
);
check(
  '… top to bottom in the same order: arranging again keeps it',
  readCollection()
    .items.map((item) => item.id)
    .join() === placedOrder.join() &&
    [...state.items]
      .sort((a, b) => a.y - b.y)
      .map((item) => item.id)
      .join() === placedOrder.join(),
  state.items.map((item) => [item.id, item.y]),
);
{
  const settled = readFileSync(COLLECTION_FILE, 'utf8');
  await menuButton.focus();
  await page.keyboard.press('Enter');
  await preview.locator('[data-colab-arrange-panel]').waitFor();
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await preview.locator('[data-colab-arrange-panel]').waitFor({ state: 'detached' });
  await page.waitForTimeout(1000);
  check('choosing Rows again writes nothing', readFileSync(COLLECTION_FILE, 'utf8') === settled);
  await settle();
  state = await layout();
}

// --- Dragging after arranging ------------------------------------------------------------------------
const shown = Object.fromEntries(state.items.map((item) => [item.id, { x: item.x, y: item.y }]));
const title = await boxInPage(page, '[data-colab-item="item-1"] [data-story-frame-title]');
const from = { x: title.x + 10, y: title.y + title.height / 2 };
await page.mouse.move(from.x, from.y);
await page.mouse.down();
await page.mouse.move(from.x + 60, from.y, { steps: 4 });
await page.mouse.move(from.x + 120, from.y, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(800);
file = readCollection();
const moved = file.items.find((item) => item.id === 'item-1').position;
check(
  'dragging a story after arranging moves it (by the drag divided by the zoom)',
  moved && Math.abs(moved.x - (shown['item-1'].x + 120 / state.zoom)) <= 1 && moved.y === shown['item-1'].y,
  { moved, shown: shown['item-1'], zoom: state.zoom },
);
check(
  '… and every other story stays where it was, now saved there',
  file.items.every(
    (item) => item.id === 'item-1' || (item.position?.x === shown[item.id].x && item.position?.y === shown[item.id].y),
  ),
  { file: file.items, shown },
);
await page.reload();
await waitForCollection(page, 4);
await settle();
state = await layout();
check(
  'after a reload every story is where it was left',
  state.items.every((item) => {
    const saved = readCollection().items.find((entry) => entry.id === item.id).position;
    return item.x === saved.x && item.y === saved.y;
  }),
  state.items,
);

// --- A file from an older version -------------------------------------------------------------------
{
  const collection = readCollection();
  const legacy = {
    ...collection,
    schemaVersion: 2,
    view: 'canvas',
    items: collection.items.map((item, i) => ({
      id: item.id,
      storyId: item.storyId,
      placement: { x: i * 500, y: 0, width: 480 },
    })),
    threads: [],
    strokes: [
      {
        id: 'stroke-1',
        color: '#ff4785',
        width: 3,
        points: [
          [0, 0],
          [100, 100],
        ],
      },
    ],
  };
  const text = JSON.stringify(legacy, null, 2) + '\n';
  writeFileSync(COLLECTION_FILE, text);
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForFunction(
    () =>
      document
        .querySelector('#storybook-preview-iframe')
        ?.contentDocument?.querySelector('[data-colab-collection-state="invalid"]'),
    null,
    { timeout: 20000 },
  );
  const message = await inPage((doc) => doc.querySelector('[data-colab-collection-state]')?.textContent ?? '');
  check(
    'a file from an older version does not open: the page names the file and says it is from an older version',
    message.includes(String(COLLECTION_FILE).split('/').pop()) && /written by an older version/.test(message),
    message,
  );
  check('… and showing it did not rewrite the file', readFileSync(COLLECTION_FILE, 'utf8') === text);
}

// --- Empty collection ---------------------------------------------------------------------------------
await writeCollection({ storyIds: [] });
await page.reload();
await page.waitForFunction(
  () =>
    !!document
      .querySelector('#storybook-preview-iframe')
      ?.contentDocument?.querySelector('[data-colab-collection-message="empty"]'),
  null,
  { timeout: 20000 },
);
const empty = await inPage((doc) => ({
  text: doc.querySelector('[data-colab-collection-message="empty"]').textContent,
  onCanvas: !!doc.querySelector('[data-colab-canvas] [data-colab-collection-message="empty"]'),
  arrangeDisabled: doc.querySelector('[data-colab-arrange-menu]')?.getAttribute('aria-disabled') === 'true',
}));
check(
  'an empty collection explains how to add stories, and mentions the agent',
  /Drag stories from the sidebar/.test(empty.text) && /Add to collection/.test(empty.text) && /agent/.test(empty.text),
  empty,
);
check('… on the canvas, with nothing to arrange', empty.onCanvas && empty.arrangeDisabled === true, empty);
await page.screenshot({ path: `${OUT}/collection-empty.png` });

check('no page errors', errors.length === 0, errors);
await browser.close();

// Dark: the page follows the manager's theme.
await writeCollection({ view: 'grid' });
const dark = await launch({ dpr: 1, width: 1440, height: 900, colorScheme: 'dark' });
await dark.page.goto(COLLECTION_URL);
await waitForCollection(dark.page, 4);
await dark.page.waitForTimeout(2000);
await dark.page.screenshot({ path: `${OUT}/collection-arrange-grid-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
