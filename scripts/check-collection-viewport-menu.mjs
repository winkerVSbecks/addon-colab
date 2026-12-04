// The collection toolbar's viewport menu (src/collection-page/collection/ViewportMenu.tsx):
// - in every view (Grid, Rows, Columns, Canvas) the menu opens; a named viewport, a custom width and
//   Default are saved in the file, and every story without a viewport of its own renders at once at
//   the chosen width (its iframe's width);
// - starting from a collection where every story has its own viewport (a per-story choice from the
//   frame header or an agent's set_story_viewport), choosing in the toolbar in every view sets the
//   collection viewport and clears every per-story choice in one write, and every story then renders
//   at the chosen width; re-choosing the checked entry clears them too; nothing is said about skipped
//   stories and there is no "Apply to all stories" any more;
// - a story's own menu marks its own viewport and "Use collection viewport" puts it back;
// - a story that sets a viewport in its story file is named in the menu as keeping it, and does; the
//   note never ends with "it." alone on its last line.
// The viewport check (check-collection-viewports) covers widths in detail on a collection where no
// story has a per-story choice; a collection where every story had one made the menu look broken
// (it saved the choice, but no story changed), which nothing checked.
// Run with `pnpm check:browser collection-viewport-menu`.
import { writeFileSync } from 'node:fs';

import {
  check,
  chooseView,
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

const trigger = preview.locator('[data-colab-viewport-menu="collection"]');
const panel = preview.locator('[data-colab-viewport-panel]');
async function openMenu() {
  for (let attempt = 0; attempt < 3 && !(await panel.isVisible()); attempt++) {
    await trigger.click();
    await panel.waitFor({ timeout: 2000 }).catch(() => {});
  }
  return panel.isVisible();
}
async function choose(key) {
  await openMenu();
  await panel.locator(`[data-colab-viewport-option="${key}"]`).click();
  await panel.waitFor({ state: 'detached' });
}

// --- Every view, no per-story choices ------------------------------------------------------------
await writeTest();
await page.goto(COLLECTION_URL);
await waitForCollection(page, 3);
for (const view of ['grid', 'rows', 'columns', 'canvas']) {
  if (view !== 'grid') await chooseView(preview, view);
  await preview.locator(`[data-colab-collection-view="${view}"]`).waitFor();
  await page.waitForTimeout(800);
  check(`${view}: the toolbar viewport menu opens`, await openMenu());
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await choose('mobile1');
  check(`${view}: Small mobile is saved`, await waitFor(() => readCollection().viewport?.name === 'mobile1'));
  check(`${view}: … and every story renders at 320`, await allAt(320), await widths());
  await openMenu();
  await preview.locator('[data-colab-viewport-width]').fill('700');
  await preview.locator('[data-colab-viewport-apply]').click();
  await panel.waitFor({ state: 'detached' });
  check(`${view}: a custom width is saved`, await waitFor(() => readCollection().viewport?.width === 700));
  // Columns keeps far columns unloaded; the first two are near.
  check(
    `${view}: … and stories render at 700`,
    await allAt(700, view === 'columns' ? ['item-0', 'item-1'] : undefined),
    await widths(),
  );
  await choose('default');
  check(`${view}: Default removes it from the file`, await waitFor(() => !('viewport' in readCollection())));
}

// --- Every story with its own viewport: a toolbar choice reaches them all, in every view ----------
const EVERY_OWN = { 0: { name: 'mobile1' }, 1: { name: 'mobile2' }, 2: { width: 600 } };
const noPerStory = () => readCollection().items.every((item) => !item.viewport);
const note = preview.locator('[data-colab-viewport-overrides]');
const applyAll = preview.locator('[data-colab-viewport-apply-all]');
for (const view of ['rows', 'grid', 'columns', 'canvas']) {
  await writeTest({ view, viewports: EVERY_OWN });
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 3);
  await preview.locator(`[data-colab-collection-view="${view}"]`).waitFor();
  await page.waitForTimeout(800);
  // Columns keeps far columns unloaded; the first two are near.
  const ids = view === 'columns' ? ['item-0', 'item-1'] : ['item-0', 'item-1', 'item-2'];
  let w = await widths();
  check(
    `${view}: every story starts at its own viewport (320, 414, 600)`,
    w['item-0'] === 320 && w['item-1'] === 414 && (view === 'columns' || w['item-2'] === 600),
    w,
  );
  await openMenu();
  check(
    `${view}: the menu names no skipped stories and offers no "Apply to all stories"`,
    (await note.count()) === 0 && (await applyAll.count()) === 0,
  );
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  const updatedBefore = readCollection().updatedAt;
  await choose('tablet');
  check(
    `${view}: Tablet is saved and every per-story viewport is cleared, in one write`,
    await waitFor(() => {
      const c = readCollection();
      return c.viewport?.name === 'tablet' && noPerStory() && c.updatedAt !== updatedBefore;
    }),
    readCollection(),
  );
  check(`${view}: … and every story renders at 834`, await allAt(834, ids), await widths());
}

// Re-choosing the checked entry, and a custom width, clear per-story viewports too.
await writeTest({ view: 'rows', viewport: { name: 'tablet' }, viewports: EVERY_OWN });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 3);
await page.waitForTimeout(800);
await openMenu();
check(
  'Tablet is checked',
  (await panel.locator('[data-colab-viewport-option="tablet"]').getAttribute('aria-checked')) === 'true',
);
await page.keyboard.press('Escape');
await panel.waitFor({ state: 'detached' });
await choose('tablet');
check('choosing the checked entry clears every per-story viewport', await waitFor(noPerStory), readCollection());
check('… and every story renders at 834', await allAt(834), await widths());
await writeTest({ view: 'rows', viewports: EVERY_OWN });
await page.waitForTimeout(800);
await openMenu();
await preview.locator('[data-colab-viewport-width]').fill('700');
await preview.locator('[data-colab-viewport-apply]').click();
await panel.waitFor({ state: 'detached' });
check(
  'a custom width clears every per-story viewport',
  await waitFor(() => readCollection().viewport?.width === 700 && noPerStory()),
  readCollection(),
);
check('… and every story renders at 700', await allAt(700), await widths());

// A story's own menu marks its own viewport, and "Use collection viewport" puts it back.
const itemTrigger = preview.locator('[data-colab-item="item-0"] [data-colab-viewport-menu="item"]');
await itemTrigger.click();
await panel.locator('[data-colab-viewport-option="mobile1"]').click();
await panel.waitFor({ state: 'detached' });
check(
  'a story menu choice is saved for that story',
  await waitFor(() => readCollection().items[0].viewport?.name === 'mobile1'),
);
check(
  '… and only it renders at 320',
  (await allAt(320, ['item-0'])) && (await allAt(700, ['item-1', 'item-2'])),
  await widths(),
);
check('… and its trigger is marked as its own', (await itemTrigger.getAttribute('data-colab-viewport-own')) === '');
await itemTrigger.click();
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
check('… and it renders at 700 again', await allAt(700), await widths());
check('… and its trigger is no longer marked', (await itemTrigger.getAttribute('data-colab-viewport-own')) === null);

// --- A story with its own viewport in its story file -------------------------------------------------
await writeTest({ storyIds: [OWN, STORIES[0]], view: 'columns' });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 2);
await page.waitForTimeout(800);
await openMenu();
const own = preview.locator('[data-colab-viewport-story-own]');
check(
  'the menu says a story keeps the viewport its story file sets',
  (await own.count()) === 1 && /1 story/.test(await own.innerText()),
  (await own.count()) ? await own.innerText() : null,
);
check('… and offers no "Apply to all stories" for it', (await applyAll.count()) === 0);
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
  return { lines: p.getClientRects().length, it: top(at, value.length), previous: top(before, at - 1) };
});
check('… its last line is not "it." alone', lastLine.it === lastLine.previous, lastLine);
await page.screenshot({ path: `${OUT}/collection-viewport-menu.png` });
await page.keyboard.press('Escape');
await choose('tablet');
await page.waitForTimeout(800);
const w = await widths();
check(
  'the story with its own viewport keeps it (320); the other takes the collection one (834)',
  w['item-0'] === 320 && w['item-1'] === 834,
  w,
);

check('no page errors', errors.length === 0, errors.list?.() ?? errors);
await browser.close();
done();
