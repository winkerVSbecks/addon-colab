// "Apply to all stories" in each story's viewport menu (src/collection-page/collection/ViewportMenu.tsx);
// the collection bar has no viewport menu:
// - in every arrangement, a story's named viewport, a custom width and "Apply Auto to all stories" are
//   applied to every story: the collection viewport is saved in the file (Auto removes it) and every
//   story renders at once at the chosen width (its iframe's width);
// - starting from a collection where every story has its own viewport, applying one story's viewport
//   in every arrangement sets the collection viewport and clears every per-story choice in one write;
//   then "Apply to all stories" is disabled in every story's menu, says why, and writes nothing;
// - the "All stories" menu works from the keyboard: Tab reaches it, the arrow keys move in it, Enter applies;
// - a story's own menu marks its own viewport and "Use collection viewport" puts it back;
// - a story that sets a viewport in its story file is named in the menu as keeping it, and does; the
//   note never ends with "it." alone on its last line.
// The viewport check (check-collection-viewports) covers widths in detail.
// Run with `pnpm check:browser collection-viewport-menu`.
import { writeFileSync } from 'node:fs';

import {
  arrange,
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  waitForCollection,
} from './collection-lib.mjs';

const OUT = process.env.OUT ?? '.';
const OWN = 'checks-viewports--own-mobile';
const STORIES = ['example-button--primary', 'example-header--logged-in', 'example-page--logged-out'];

/** Writes the test collection: `viewports[i]` is item i's own viewport choice. */
async function writeTest({ storyIds = STORIES, view = 'grid', viewports = {}, viewport } = {}) {
  writeFileSync(
    COLLECTION_FILE,
    JSON.stringify(
      {
        schemaVersion: 3,
        id: 'collection',
        name: 'Collection',
        view,
        ...(viewport ? { viewport } : {}),
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        items: storyIds.map((storyId, index) => ({
          id: `item-${index}`,
          storyId,
          ...(viewports[index] ? { viewport: viewports[index] } : {}),
        })),
        threads: [],
      },
      null,
      2,
    ) + '\n',
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
}

const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');

/** Each item's iframe width (CSS px, before any scaling), or null while it has none. */
const widths = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((el) => [
        el.getAttribute('data-colab-item'),
        el.querySelector('iframe')?.offsetWidth ?? null,
      ]),
    );
  });
/** Marks every frame's window, to tell a resize from a reload. */
const mark = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    for (const iframe of doc.querySelectorAll('[data-colab-item] iframe')) iframe.contentWindow.__colabMark = true;
  });
/** Whether every frame (or the given items' frames) still has the window `mark` marked. */
const marked = (ids) =>
  page.evaluate((ids) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return [...doc.querySelectorAll('[data-colab-item]')]
      .filter((el) => !ids || ids.includes(el.getAttribute('data-colab-item')))
      .every((el) => el.querySelector('iframe')?.contentWindow.__colabMark === true);
  }, ids);

async function waitFor(predicate, timeout = 5000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() > until) return false;
    await page.waitForTimeout(100);
  }
}
const allAt = (width, ids = ['item-0', 'item-1', 'item-2']) =>
  waitFor(async () => {
    const w = await widths();
    return ids.every((id) => w[id] === width);
  });

const panel = preview.locator('[data-colab-viewport-panel]');
const itemTrigger = (id) => preview.locator(`[data-colab-item="${id}"] [data-colab-viewport-menu="item"]`);
async function openMenu(id) {
  // From the keyboard: wide stories can overlap, and one frame can cover another's menu button.
  for (let attempt = 0; attempt < 3 && !(await panel.isVisible()); attempt++) {
    await itemTrigger(id).focus();
    await page.keyboard.press('Enter');
    await panel.waitFor({ timeout: 2000 }).catch(() => {});
  }
  return panel.isVisible();
}
async function close() {
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
}
async function choose(id, key) {
  await openMenu(id);
  await panel.locator(`[data-colab-viewport-option="${key}"]`).click();
  await panel.waitFor({ state: 'detached' });
}
const applyAll = panel.locator('[data-colab-viewport-apply-all]');
const applyAuto = panel.locator('[data-colab-viewport-apply-auto]');
async function apply(id, auto = false) {
  await openMenu(id);
  await (auto ? applyAuto : applyAll).click();
  await panel.waitFor({ state: 'detached' });
}
const noPerStory = () => readCollection().items.every((item) => !item.viewport);

// --- Every arrangement, no per-story choices -------------------------------------------------------
await writeTest();
await page.goto(COLLECTION_URL);
await waitForCollection(page, 3);
check(
  'the collection bar has no viewport menu',
  (await preview.locator('[data-colab-collection-toolbar] [data-colab-viewport-menu]').count()) === 0,
);
for (const view of ['grid', 'rows', 'columns']) {
  if (view !== 'grid') await arrange(preview, view);
  await preview.locator(`[data-colab-collection-arrangement="${view}"]`).waitFor();
  await page.waitForTimeout(800);
  check(`${view}: a story's viewport menu opens`, await openMenu('item-0'));
  await close();
  await choose('item-0', 'mobile1');
  await apply('item-0');
  check(
    `${view}: Small mobile applied to all is saved, with no per-story choice left`,
    await waitFor(() => readCollection().viewport?.name === 'mobile1' && noPerStory()),
    readCollection(),
  );
  check(`${view}: … and every story renders at 320`, await allAt(320), await widths());
  await openMenu('item-2');
  await preview.locator('[data-colab-viewport-width]').fill('700');
  await preview.locator('[data-colab-viewport-apply]').click();
  await panel.waitFor({ state: 'detached' });
  await apply('item-2');
  check(
    `${view}: a custom width applied to all is saved`,
    await waitFor(() => readCollection().viewport?.width === 700),
  );
  check(`${view}: … and stories render at 700`, await allAt(700), await widths());
  await apply('item-1', true);
  check(
    `${view}: Auto applied to all removes it from the file`,
    await waitFor(() => !('viewport' in readCollection())),
  );
  check(`${view}: … and stories render at 480`, await allAt(480), await widths());
}

// --- Every story with its own viewport: one story's reaches them all, in every view ---------------
const EVERY_OWN = { 0: { name: 'mobile1' }, 1: { name: 'mobile2' }, 2: { width: 600 } };
const note = panel.locator('[data-colab-viewport-apply-note]');
for (const view of ['rows', 'grid', 'columns', 'canvas']) {
  await writeTest({ view, viewports: EVERY_OWN });
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 3);
  await preview.locator(`[data-colab-collection-arrangement="${view === 'canvas' ? 'grid' : view}"]`).waitFor();
  await page.waitForTimeout(800);
  const ids = ['item-0', 'item-1', 'item-2'];
  let w = await widths();
  check(
    `${view}: every story starts at its own viewport (320, 414, 600)`,
    w['item-0'] === 320 && w['item-1'] === 414 && w['item-2'] === 600,
    w,
  );
  await openMenu('item-1');
  check(
    `${view}: the menu offers "Apply to all stories" with Large mobile, and says what it does`,
    (await applyAll.getAttribute('aria-disabled')) === null &&
      /Large mobile/.test(await applyAll.innerText()) &&
      /Every story renders at Large mobile/.test(await note.innerText()),
  );
  await close();
  const updatedBefore = readCollection().updatedAt;
  await apply('item-1');
  check(
    `${view}: Large mobile is saved and every per-story viewport is cleared, in one write`,
    await waitFor(() => {
      const c = readCollection();
      return c.viewport?.name === 'mobile2' && noPerStory() && c.updatedAt !== updatedBefore;
    }),
    readCollection(),
  );
  check(`${view}: … and every story renders at 414`, await allAt(414, ids), await widths());
}

// Every story now renders at Large mobile: applying it again is disabled, says why, and writes nothing.
await openMenu('item-0');
check(
  '"Apply to all stories" is disabled once every story renders at it',
  (await applyAll.getAttribute('aria-disabled')) === 'true' &&
    (await note.innerText()) === 'Every story already renders at Large mobile.',
);
const updatedBefore = readCollection().updatedAt;
// Playwright will not click an aria-disabled button; the page must ignore a click that gets through.
await applyAll.evaluate((button) => button.click());
await page.waitForTimeout(400);
check('… and clicking it writes nothing', readCollection().updatedAt === updatedBefore);
await close();

// The keyboard: from the menu's checked option, Tab reaches the custom width, its Apply, then the
// "All stories" menu; the arrow keys move in it; Enter applies.
await writeTest({ view: 'rows', viewport: { name: 'tablet' }, viewports: EVERY_OWN });
await page.waitForTimeout(800);
await itemTrigger('item-2').focus();
await page.keyboard.press('Enter');
await panel.waitFor();
for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
const focused = () =>
  page.evaluate(() => {
    const el = document.querySelector('#storybook-preview-iframe').contentDocument.activeElement;
    return el?.getAttribute('data-colab-viewport-apply-all') !== null
      ? 'apply-all'
      : el?.getAttribute('data-colab-viewport-apply-auto') !== null
        ? 'apply-auto'
        : el?.outerHTML.slice(0, 80);
  });
check('Tab reaches "Apply to all stories"', (await focused()) === 'apply-all', await focused());
await page.keyboard.press('ArrowDown');
check('… ArrowDown moves to "Apply Auto to all stories"', (await focused()) === 'apply-auto', await focused());
await page.keyboard.press('ArrowUp');
await page.keyboard.press('Enter');
await panel.waitFor({ state: 'detached' });
check(
  '… and Enter applies 600px to every story',
  await waitFor(() => readCollection().viewport?.width === 600 && noPerStory()),
  readCollection(),
);
check('… which renders at 600', await allAt(600), await widths());

// A story's own menu marks its own viewport, and "Use collection viewport" puts it back.
await choose('item-0', 'mobile1');
check(
  'a story menu choice is saved for that story',
  await waitFor(() => readCollection().items[0].viewport?.name === 'mobile1'),
);
check(
  '… and only it renders at 320',
  (await allAt(320, ['item-0'])) && (await allAt(600, ['item-1', 'item-2'])),
  await widths(),
);
check(
  '… and its trigger is marked as its own',
  (await itemTrigger('item-0').getAttribute('data-colab-viewport-own')) === '',
);
await openMenu('item-0');
const ownLine = panel.locator('[data-colab-viewport-own]');
check(
  'its menu says it has its own viewport',
  (await ownLine.count()) === 1 && /Its own viewport in this collection: Small mobile/.test(await ownLine.innerText()),
);
const back = panel.locator('[data-colab-viewport-option="default"]');
check(
  '… and offers "Use collection viewport"',
  /Use collection viewport/.test(await back.innerText()),
  await back.innerText(),
);
await back.click();
await panel.waitFor({ state: 'detached' });
check('"Use collection viewport" clears its own', await waitFor(noPerStory), readCollection());
check('… and it renders at 600 again', await allAt(600), await widths());
check(
  '… and its trigger is no longer marked',
  (await itemTrigger('item-0').getAttribute('data-colab-viewport-own')) === null,
);

// --- A story with its own viewport in its story file -------------------------------------------------
await writeTest({ storyIds: [OWN, STORIES[0], STORIES[1]], view: 'columns' });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 3);
await page.waitForTimeout(800);
await choose('item-1', 'tablet');
await openMenu('item-1');
const own = preview.locator('[data-colab-viewport-story-own]');
check(
  'the menu says a story keeps the viewport its story file sets',
  (await own.count()) === 1 && /1 story/.test(await own.innerText()),
  (await own.count()) ? await own.innerText() : null,
);
// The note's last line is never "it." alone: the last two words share a line.
const lastLine = await own.evaluate((p) => {
  const text = p.firstChild;
  const value = text.textContent;
  const top = (start, end) => {
    const range = p.ownerDocument.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    return Math.round(range.getBoundingClientRect().top);
  };
  const at = value.lastIndexOf('it.');
  const before = value.slice(0, at - 1).lastIndexOf(' ') + 1;
  return { at, it: top(at, value.length), previous: top(before, at - 1) };
});
check('… its last line is not "it." alone', lastLine.it === lastLine.previous, lastLine);
await page.screenshot({ path: `${OUT}/collection-viewport-menu.png` });
await applyAll.click();
await panel.waitFor({ state: 'detached' });
check('Tablet is applied to all', await waitFor(() => readCollection().viewport?.name === 'tablet' && noPerStory()));
await page.waitForTimeout(800);
const w = await widths();
check(
  'the story with its own viewport keeps it (320); the others take the collection one (834)',
  w['item-0'] === 320 && w['item-1'] === 834 && w['item-2'] === 834,
  w,
);

check('no page errors', errors.length === 0, errors.list?.() ?? errors);
await browser.close();
done();
