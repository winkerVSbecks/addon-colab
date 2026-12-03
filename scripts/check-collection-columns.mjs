// The collection page's Columns view (src/canvas-page/collection):
// - switching to Columns saves view "columns" in the file, and the page opens in it after a reload;
// - stories sit side by side at full size (480 wide, not scaled), each as tall as its story, tops aligned;
// - the row scrolls sideways with a trackpad (horizontal wheel), Shift+wheel and the keyboard, keeps
//   its end padding, and the page scrolls down when a story is taller than it;
// - dragging a grip sideways and the grip's arrow keys reorder (no story reloads); a sidebar story
//   lands where it is dropped; remove and Undo;
// - with 30 stories only columns near the visible area have a story iframe: far columns unload.
// Run with `pnpm check:browser collection-columns`.
import {
  CANVAS_URL,
  STORIES,
  boxInPage,
  check,
  done,
  itemIds,
  launch,
  mouseDrag,
  readCanvas,
  shownIds,
  waitForCollection,
  waitForIds,
  writeCanvas,
} from './collection-lib.mjs';

/** `COLUMN_WIDTH` in collection-layout.ts plus the frame body's 1px border on each side. */
const COLUMN = 482;
const GAP = 24;

await writeCanvas({ view: 'grid' });
// 640 high, so the Page story is taller than the page.
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 640 });
await page.goto(CANVAS_URL);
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

const layout = () =>
  inPage((doc) => {
    const scroller = doc.querySelector('[data-colab-collection-scroller]');
    const view = scroller.getBoundingClientRect();
    return {
      view: doc.querySelector('[data-colab-collection]').getAttribute('data-colab-collection-view'),
      checked: doc.querySelector('[data-colab-view][aria-checked="true"]')?.getAttribute('data-colab-view'),
      switcher: [...doc.querySelectorAll('[data-colab-view]')].map((el) => el.textContent),
      scroller: {
        left: scroller.scrollLeft,
        top: scroller.scrollTop,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        right: Math.round(view.right),
      },
      items: [...doc.querySelectorAll('[data-colab-item]')]
        .sort((a, b) => Number(a.style.order) - Number(b.style.order))
        .map((item) => {
          const frame = item.querySelector('[data-story-frame]');
          const body = frame.querySelector('[data-status]');
          const r = frame.getBoundingClientRect();
          const b = body.getBoundingClientRect();
          return {
            id: item.getAttribute('data-colab-item'),
            left: Math.round(r.left),
            right: Math.round(r.right),
            top: Math.round(r.top),
            bodyWidth: Math.round(b.width),
            bodyHeight: Math.round(b.height),
            transform: body.firstElementChild.style.transform,
            iframe: !!frame.querySelector('iframe'),
            status: frame.getAttribute('data-story-frame-status'),
          };
        }),
    };
  });

const scrollTo = (left, top = 0) =>
  inPage(
    (doc, [x, y]) => {
      const scroller = doc.querySelector('[data-colab-collection-scroller]');
      scroller.scrollLeft = x;
      scroller.scrollTop = y;
    },
    [left, top],
  );

// Switch to Columns.
let state = await layout();
check(
  'the view switcher reads Grid, Rows, Columns, Canvas',
  state.switcher.join() === 'Grid,Rows,Columns,Canvas',
  state.switcher,
);
await preview.locator('[data-colab-view="columns"]').click();
await page.waitForTimeout(800);
check('switching to Columns saves view "columns" in the file', readCanvas().view === 'columns', readCanvas().view);
await page.waitForTimeout(2500);
state = await layout();
check('Columns is checked and shown', state.view === 'columns' && state.checked === 'columns', state.view);
check(
  'columns sit side by side, left to right in list order',
  state.items.every((item, i) => i === 0 || item.left >= state.items[i - 1].right + GAP - 1),
  state.items.map((item) => [item.id, item.left, item.right]),
);
check(
  '… with their tops aligned',
  new Set(state.items.map((item) => item.top)).size === 1,
  state.items.map((item) => item.top),
);
check(
  `… each ${COLUMN}px wide at full size (not scaled)`,
  state.items.every((item) => item.bodyWidth === COLUMN && !/scale/.test(item.transform)),
  state.items.map((item) => [item.bodyWidth, item.transform]),
);
check(
  '… and as tall as its own story',
  new Set(state.items.map((item) => item.bodyHeight)).size > 1,
  state.items.map((item) => [item.id, item.bodyHeight]),
);
check(
  'the row is wider than the page, so it scrolls sideways',
  state.scroller.scrollWidth > state.scroller.clientWidth,
  state.scroller,
);
check(
  'a story taller than the page makes it scroll down',
  state.scroller.scrollHeight > state.scroller.clientHeight + 100,
  { scroller: state.scroller, heights: state.items.map((item) => item.bodyHeight) },
);
await page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-columns.png` });

// Survives a reload.
await page.reload();
await waitForCollection(page, 4);
state = await layout();
check('after a reload the page opens in Columns', state.view === 'columns' && state.checked === 'columns', state.view);

// Scrolling.
await page.waitForTimeout(1500);
const scroller = await boxInPage(page, '[data-colab-collection-scroller]');
await page.mouse.move(scroller.x + scroller.width / 2, scroller.y + scroller.height / 2);
await page.mouse.wheel(300, 0);
await page.waitForTimeout(400);
state = await layout();
check('a horizontal wheel (trackpad) scrolls the row sideways', state.scroller.left > 0, state.scroller);
await scrollTo(0);
await page.keyboard.down('Shift');
await page.mouse.wheel(0, 300);
await page.keyboard.up('Shift');
await page.waitForTimeout(400);
state = await layout();
check('Shift+wheel scrolls the row sideways', state.scroller.left > 0 && state.scroller.top === 0, state.scroller);
await scrollTo(0);
await page.mouse.wheel(0, 300);
await page.waitForTimeout(400);
state = await layout();
check('a plain wheel scrolls the page down', state.scroller.top > 0 && state.scroller.left === 0, state.scroller);
await scrollTo(0);

const tabbable = await inPage((doc) => doc.querySelector('[data-colab-collection-scroller]').tabIndex);
check('the scroller takes keyboard focus', tabbable === 0, tabbable);
await preview.locator('[data-colab-collection-scroller]').focus();
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(500);
state = await layout();
check('ArrowRight on the focused row scrolls it sideways', state.scroller.left > 0, state.scroller);
await page.keyboard.press('ArrowLeft');
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(500);
check('… and ArrowLeft scrolls it back', (await layout()).scroller.left === 0, (await layout()).scroller);
await scrollTo(100000);
await page.waitForTimeout(500);
state = await layout();
const last = state.items.at(-1);
check(
  'scrolled to the end, the last column keeps the page padding after it',
  last.right <= state.scroller.right - GAP + 1 && last.right >= state.scroller.right - GAP - 20,
  { last, scroller: state.scroller },
);
await scrollTo(0);
await page.waitForTimeout(800);

// Reorder by dragging a grip sideways, and with its arrow keys; no story reloads.
const mark = () =>
  inPage((doc) => {
    for (const item of doc.querySelectorAll('[data-colab-item]')) {
      const win = item.querySelector('iframe')?.contentWindow;
      if (win) win.__colabMark = item.getAttribute('data-colab-item');
    }
  });
const marked = () =>
  inPage((doc) =>
    Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((item) => [
        item.getAttribute('data-colab-item'),
        item.querySelector('iframe')?.contentWindow?.__colabMark ?? null,
      ]),
    ),
  );

/** Drags item `id`'s grip onto the left (or right) part of item `targetId`'s body. */
async function dragGrip(id, targetId, { after = false } = {}) {
  const grip = await boxInPage(page, `[data-colab-item="${id}"] [data-colab-item-grip]`);
  const target = await boxInPage(page, `[data-colab-item="${targetId}"] [data-status]`);
  const at = { x: after ? target.x + target.width - 10 : target.x + 10, y: target.y + Math.min(40, target.height / 2) };
  await mouseDrag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, at);
}

await mark();
const before = await marked();
await dragGrip('item-0', 'item-1', { after: true });
check(
  'dragging a grip onto the right part of the next column moves it after',
  itemIds().join() === 'item-1,item-0,item-2,item-3',
  itemIds(),
);
await waitForIds(page, ['item-1', 'item-0', 'item-2', 'item-3'], 5000).catch(() => undefined);
state = await layout();
check(
  '… the page shows the new order, left to right',
  state.items.map((item) => item.id).join() === 'item-1,item-0,item-2,item-3' &&
    state.items.every((item, i) => i === 0 || item.left > state.items[i - 1].left),
  state.items.map((item) => [item.id, item.left]),
);
const kept = await marked();
check(
  '… and no story reloaded',
  Object.values(before).some(Boolean) &&
    Object.entries(before).every(([id, value]) => value === null || kept[id] === value),
  { before, after: kept },
);
await dragGrip('item-2', 'item-1');
check(
  'dragging onto the left part of a column moves it before',
  itemIds().join() === 'item-2,item-1,item-0,item-3',
  itemIds(),
);

await preview.locator('[data-colab-item="item-2"] [data-colab-item-grip]').focus();
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(800);
check(
  'ArrowRight twice on a grip moves the story two places right',
  itemIds().join() === 'item-1,item-0,item-2,item-3',
  itemIds(),
);
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(600);
check('ArrowLeft moves it one place left', itemIds().join() === 'item-1,item-2,item-0,item-3', itemIds());
await waitForIds(page, itemIds(), 5000).catch(() => undefined);
check('… the page follows', (await shownIds(page)).join() === itemIds().join(), await shownIds(page));

// A sidebar story lands where it is dropped: the left part of the second column → before it.
const row = (id) => page.locator(`[role="row"][data-item-id="${id}"]`);
if ((await row('example-button').getAttribute('aria-expanded')) !== 'true') await row('example-button').click();
await row('example-button--small').waitFor();
await scrollTo(0);
await page.waitForTimeout(300);
let ids = itemIds();
const source = await row('example-button--small').boundingBox();
const second = await boxInPage(page, `[data-colab-item="${ids[1]}"] [data-status]`);
await mouseDrag(
  page,
  { x: source.x + source.width - 44, y: source.y + source.height / 2 },
  { x: second.x + 10, y: second.y + Math.min(40, second.height / 2) },
);
let items = readCanvas().items;
const added = items.find((item) => !ids.includes(item.id));
check('a sidebar story dropped on a column is added', added?.storyId === 'example-button--small', items);
check(
  '… before the column it was dropped on',
  items[1]?.id === added?.id,
  items.map((item) => item.storyId),
);
await waitForIds(
  page,
  items.map((item) => item.id),
  5000,
).catch(() => undefined);

// Remove, then Undo.
ids = itemIds();
await preview.locator(`[data-colab-item="${added.id}"] [data-story-frame] button[aria-label="Remove"]`).click();
await page.waitForTimeout(800);
check('the remove button takes the column out of the file', !itemIds().includes(added.id), itemIds());
await preview.locator('[data-colab-notice-action]').click();
await page.waitForTimeout(800);
check('Undo puts it back in the same place', itemIds().join() === ids.join(), itemIds());

check('no page errors', errors.length === 0, errors);
await browser.close();

// 30 stories: far columns unload.
const COUNT = 30;
await writeCanvas({ view: 'columns', storyIds: Array.from({ length: COUNT }, (_, i) => STORIES[i % STORIES.length]) });
const long = await launch({ dpr: 1, width: 1440, height: 800 });
await long.page.goto(CANVAS_URL);
await waitForCollection(long.page, COUNT);
await long.page.waitForTimeout(2500);

const columns = () =>
  long.page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const scroller = doc.querySelector('[data-colab-collection-scroller]');
    const view = scroller.getBoundingClientRect();
    return {
      viewport: { left: view.left, right: view.right, width: view.width },
      frames: [...doc.querySelectorAll('[data-colab-item]')]
        .sort((a, b) => Number(a.style.order) - Number(b.style.order))
        .map((item) => {
          const frame = item.querySelector('[data-story-frame]');
          const r = frame.getBoundingClientRect();
          return {
            id: item.getAttribute('data-colab-item'),
            iframe: !!frame.querySelector('iframe'),
            status: frame.getAttribute('data-story-frame-status'),
            left: Math.round(r.left),
            right: Math.round(r.right),
          };
        }),
    };
  });
/** Whether a column is within `margin` viewport widths of the scroller's visible area. */
const near = ({ viewport }, frame, margin) =>
  frame.right >= viewport.left - margin * viewport.width && frame.left <= viewport.right + margin * viewport.width;

let cols = await columns();
let loaded = cols.frames.filter((frame) => frame.iframe);
check(`${COUNT} columns on the page`, cols.frames.length === COUNT, cols.frames.length);
check(
  'at the start only the first columns have an iframe',
  loaded.length > 0 && loaded.length < COUNT / 3,
  loaded.length,
);
check(
  '… all of them within the unload margin (150%) sideways',
  loaded.every((frame) => near(cols, frame, 1.5)),
  loaded.map((frame) => [frame.id, frame.left]),
);
check(
  'far columns are placeholders',
  cols.frames.slice(-5).every((frame) => !frame.iframe && frame.status === 'idle'),
  cols.frames.slice(-5),
);

const setLeft = (value) =>
  long.page.evaluate((x) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    doc.querySelector('[data-colab-collection-scroller]').scrollLeft = x;
  }, value);
const lastReady = () =>
  long.page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const items = [...doc.querySelectorAll('[data-colab-item]')].sort(
        (a, b) => Number(a.style.order) - Number(b.style.order),
      );
      return items.at(-1)?.querySelector('[data-story-frame]')?.getAttribute('data-story-frame-status') === 'ready';
    },
    null,
    { timeout: 20000 },
  );
await setLeft(1e6);
await lastReady();
await long.page.waitForTimeout(800);
cols = await columns();
loaded = cols.frames.filter((frame) => frame.iframe);
check('scrolled to the end, the last column is loaded', cols.frames.at(-1).iframe, cols.frames.at(-1));
check(
  '… the first columns are unloaded (far columns unload)',
  cols.frames.slice(0, 3).every((frame) => !frame.iframe && frame.status === 'idle'),
  cols.frames.slice(0, 3),
);
check(
  '… and every loaded column is within the unload margin',
  loaded.every((frame) => near(cols, frame, 1.5)) && loaded.length < COUNT / 3,
  loaded.map((frame) => [frame.id, frame.left]),
);
await setLeft(0);
await long.page.waitForFunction(
  () =>
    document
      .querySelector('#storybook-preview-iframe')
      .contentDocument.querySelector('[data-colab-item="item-0"] [data-story-frame]')
      ?.getAttribute('data-story-frame-status') === 'ready',
  null,
  { timeout: 20000 },
);
check('scrolling back to the start loads the first column again', true);
check('no page errors (30 columns)', long.errors.length === 0, long.errors);
await long.browser.close();

// Dark.
await writeCanvas({ view: 'columns' });
const dark = await launch({ dpr: 1, width: 1440, height: 800, colorScheme: 'dark' });
await dark.page.goto(CANVAS_URL);
await waitForCollection(dark.page, 4);
await dark.page.waitForTimeout(2000);
await dark.page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-columns-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
