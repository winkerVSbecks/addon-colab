// The collection page's views (src/canvas-page/collection):
// - Grid: stories laid out at a desktop width (1280) and scaled down into equal cards that wrap;
// - Rows: one story per row at the page's full width and the story's own size, stacked;
// - Canvas: the free layout (checked in detail by check-collection-canvas), the stories kept in the file;
// - the toolbar shows the canvas description; the view switcher is a radio group whose arrow keys
//   select the next or previous view;
// - the chosen view is saved in the canvas file and is there after a reload;
// - an empty canvas explains how to add stories; no Chrome-version gate.
// Run with `pnpm check:browser collection-views`.
import { CANVAS_URL, check, done, launch, readCanvas, waitForCollection, writeCanvas } from './collection-lib.mjs';

const NOTE = 'Avatar spacing looks off next to the new logo, and the menu wraps too early at tablet widths.';
const DESCRIPTION = 'Header and page states to review before the navigation change ships.';
await writeCanvas({ view: 'grid', notes: { 1: NOTE }, description: DESCRIPTION });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(CANVAS_URL);
await waitForCollection(page, 4);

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
    const style = getComputedStyle(scroller);
    const content = scroller.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return {
      view: doc.querySelector('[data-colab-collection]').getAttribute('data-colab-collection-view'),
      checked: doc.querySelector('[data-colab-view][aria-checked="true"]')?.getAttribute('data-colab-view'),
      content,
      items: [...doc.querySelectorAll('[data-colab-item]')].map((item) => {
        const frame = item.querySelector('[data-story-frame]');
        const body = frame.querySelector('[data-status]');
        const stage = body.firstElementChild;
        const r = frame.getBoundingClientRect();
        return {
          id: item.getAttribute('data-colab-item'),
          bodyTop: Math.round(body.getBoundingClientRect().top),
          noteHeight: Math.round(frame.querySelector('[data-mode="line"]')?.getBoundingClientRect().height ?? 0),
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          bodyHeight: Math.round(body.getBoundingClientRect().height),
          stageWidth: stage.offsetWidth,
          transform: stage.style.transform,
        };
      }),
    };
  });

const description = await inPage((doc) => {
  const element = doc.querySelector('[data-colab-collection-description]');
  return element && { text: element.textContent, title: element.getAttribute('title') };
});
check(
  'the toolbar shows the canvas description (in full in its tooltip)',
  description?.text === DESCRIPTION && description.title === DESCRIPTION,
  description,
);

// Grid.
let state = await layout();
check("opens in the file's view (grid), with Grid checked", state.view === 'grid' && state.checked === 'grid', state);
check('no "Chrome 157" gate on the page', !(await inPage((doc) => doc.body.textContent.includes('Chrome 157'))));
const widths = new Set(state.items.map((item) => item.width));
const heights = new Set(state.items.map((item) => item.bodyHeight));
check('grid cards are equal (same width and body height)', widths.size === 1 && heights.size === 1, state.items);
const firstRow = state.items.filter((item) => item.top === state.items[0].top);
check(
  'a note does not push its card out of line: bodies in a row start at the same height',
  firstRow.length > 1 && new Set(firstRow.map((item) => item.bodyTop)).size === 1,
  firstRow.map((item) => [item.id, item.bodyTop]),
);
check(
  '… the note is one line in the grid',
  state.items.every((item) => item.noteHeight > 0 && item.noteHeight <= 20),
  state.items.map((item) => item.noteHeight),
);
const tops = new Set(state.items.map((item) => item.top));
check(
  'grid cards wrap into rows of several cards',
  tops.size < state.items.length && state.items.length > 1,
  state.items,
);
check(
  'grid stories are laid out at 1280px and scaled down to the card',
  state.items.every((item) => item.stageWidth === 1280 && /^scale\(0\.\d+\)$/.test(item.transform)),
  state.items.map((item) => [item.stageWidth, item.transform]),
);
check(
  '… the card body keeps the 1280×800 shape',
  state.items.every((item) => Math.abs(item.bodyHeight / (item.width - 2) - 800 / 1280) < 0.01),
  state.items.map((item) => [item.width, item.bodyHeight]),
);

await page.waitForTimeout(1500);
await page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-grid.png` });

// Rows: saved to the file, full width, stacked.
await page.frameLocator('#storybook-preview-iframe').locator('[data-colab-view="rows"]').click();
await page.waitForTimeout(800);
check('switching to Rows saves view "rows" in the file', readCanvas().view === 'rows', readCanvas().view);
await page.waitForTimeout(1500);
state = await layout();
check('Rows is checked and shown', state.view === 'rows' && state.checked === 'rows', state.view);
check(
  'each row is the full width of the page',
  state.items.every((item) => Math.abs(item.width - state.content) <= 1),
  { content: state.content, widths: state.items.map((item) => item.width) },
);
check(
  'rows are stacked one per row',
  state.items.every((item, index) => index === 0 || item.top > state.items[index - 1].top) &&
    new Set(state.items.map((item) => item.left)).size === 1,
  state.items.map((item) => [item.left, item.top]),
);
check(
  'rows show stories at full size (no scaling)',
  state.items.every((item) => !item.transform && item.stageWidth === item.width - 2),
  state.items,
);
const noted = await inPage(
  (doc) => doc.querySelector('[data-colab-item="item-1"] [data-story-frame-note]')?.textContent,
);
check('rows show the whole note', noted === NOTE, noted);
const button = state.items.find((item) => item.id === 'item-0');
const pageStory = state.items.find((item) => item.id === 'item-2');
check(
  'row height follows the story (a button is shorter than a page)',
  button.bodyHeight < 200 && pageStory.bodyHeight > button.bodyHeight * 2,
  { button: button.bodyHeight, page: pageStory.bodyHeight },
);

await page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-rows.png` });

// The view is still Rows after a reload.
await page.reload();
await waitForCollection(page, 4);
state = await layout();
check('after a reload the page opens in Rows', state.view === 'rows' && state.checked === 'rows', state.view);

// Canvas: the free layout; the stories stay in the file.
await page.frameLocator('#storybook-preview-iframe').locator('[data-colab-view="canvas"]').click();
await page.waitForTimeout(800);
check('switching to Canvas saves view "canvas"', readCanvas().view === 'canvas', readCanvas().view);
const canvasFrames = await inPage(
  (doc) => doc.querySelectorAll('[data-colab-canvas-view] [data-colab-item] [data-story-frame]').length,
);
check('Canvas shows the stories on the pan-and-zoom surface', canvasFrames === 4, canvasFrames);
check('… and keeps the stories in the file', readCanvas().items.length === 4, readCanvas().items.length);

// Back to Grid.
await page.frameLocator('#storybook-preview-iframe').locator('[data-colab-view="grid"]').click();
await waitForCollection(page, 4);
check('switching back to Grid saves view "grid"', readCanvas().view === 'grid', readCanvas().view);

// The view switcher's arrow keys select a view (ARIA radio group), wrapping at the ends.
const preview = page.frameLocator('#storybook-preview-iframe');
await preview.locator('[data-colab-view="grid"]').focus();
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(800);
const focused = () => inPage((doc) => doc.activeElement?.getAttribute('data-colab-view') ?? null);
check(
  'ArrowRight on Grid selects Rows, saves it and moves focus to it',
  readCanvas().view === 'rows' && (await focused()) === 'rows',
  { view: readCanvas().view, focused: await focused() },
);
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(400);
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(800);
check(
  'ArrowLeft twice from Rows wraps round to Canvas',
  readCanvas().view === 'canvas' && (await focused()) === 'canvas',
  { view: readCanvas().view, focused: await focused() },
);
await preview.locator('[data-colab-view="grid"]').click();
await waitForCollection(page, 4);

// Empty canvas.
await writeCanvas({ storyIds: [] });
await page.reload();
await page.waitForFunction(
  () =>
    !!document
      .querySelector('#storybook-preview-iframe')
      ?.contentDocument?.querySelector('[data-colab-collection-message="empty"]'),
  null,
  { timeout: 20000 },
);
const empty = await inPage((doc) => doc.querySelector('[data-colab-collection-message="empty"]').textContent);
check(
  'an empty canvas explains how to add stories, and mentions the agent',
  /Drag stories from the sidebar/.test(empty) && /Add to canvas/.test(empty) && /agent/.test(empty),
  empty,
);
await page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-empty.png` });

check('no page errors', errors.length === 0, errors);
await browser.close();

// Dark: the page follows the manager's theme.
await writeCanvas({ view: 'grid' });
const dark = await launch({ dpr: 1, width: 1440, height: 900, colorScheme: 'dark' });
await dark.page.goto(CANVAS_URL);
await waitForCollection(dark.page, 4);
await dark.page.waitForTimeout(2000);
await dark.page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-grid-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
