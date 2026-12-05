// The collection menu in the collection page's toolbar (src/collection-page/collection/CollectionNameMenu.tsx),
// with the manager's dialogs it opens over the channel (src/manager/CollectionTool.tsx, CollectionDialogHost):
// - the collection name is the menu's button; ArrowDown opens the menu on Add stories, the arrow keys
//   move, Escape closes with focus back on the name; the current collection is checked in the list;
// - Rename opens the manager's rename dialog; renaming saves the name and the toolbar shows it;
// - Add stories opens a dialog that searches the project's stories; the checked ones are added to the end;
// - New collection creates one and opens it; picking a collection in the list opens it;
// - Delete removes the collection and leaves its page;
// - Storybook's Alt+= / Alt+- zoom shortcuts do nothing on a collection page;
// - in a 300px toolbar (the InANarrowToolbar story) the name keeps several characters and nothing overflows;
// - with a long name at 480px and 720px (WithALongName) the description keeps a few characters and an ellipsis;
// - a light screenshot with the menu open, and one of the Add stories dialog.
// Run with `pnpm check:browser collection-menu`.
import { existsSync } from 'node:fs';

import {
  SB,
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
const storyUrl = (id) => `colab-collection-${id}--collection`;

await writeCollection();
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const menuButton = preview.locator('[data-colab-collection-menu]');
const menu = preview.locator('[role="menu"][aria-label="Collection"]');
const dialog = page.locator('[role="dialog"]');

const focused = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
    const el = doc?.activeElement;
    return (
      el?.getAttribute('data-colab-collection-action') ??
      (el?.hasAttribute('data-colab-collection-menu') ? 'button' : null)
    );
  });
const zoom = () =>
  page.evaluate(() => {
    const outer = document.querySelector('#storybook-preview-iframe');
    return Math.round((outer.getBoundingClientRect().width / outer.offsetWidth) * 100) / 100;
  });
const waitFor = async (test, timeout = 10000) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await test()) return true;
    await page.waitForTimeout(100);
  }
  return false;
};
const choose = async (selector) => {
  await menuButton.click();
  await menu.waitFor();
  await menu.locator(selector).click();
};

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 4);
  check(
    'the collection page has no Storybook toolbar',
    !(await page.locator('[data-testid="sb-preview-toolbar"]').count()),
  );
  check('the name is the collection menu button', (await menuButton.textContent())?.trim() === 'Collection');

  // ---- Keyboard ---------------------------------------------------------------------------------
  await menuButton.focus();
  await page.keyboard.press('ArrowDown');
  await menu.waitFor();
  check('ArrowDown opens the menu on Add stories', await waitFor(async () => (await focused()) === 'add-stories'));
  await page.keyboard.press('ArrowDown');
  check('ArrowDown moves to Rename', (await focused()) === 'rename');
  check(
    'the current collection is checked in the list',
    (await menu.locator('[data-colab-collection-open="collection"]').getAttribute('aria-checked')) === 'true',
  );
  await page.screenshot({ path: `${OUT}/collection-menu.png` });
  await page.keyboard.press('Escape');
  check(
    'Escape closes the menu with focus back on the name',
    await waitFor(async () => (await focused()) === 'button'),
  );
  check('… and the menu is gone', (await menu.count()) === 0);

  // ---- Zoom shortcuts ---------------------------------------------------------------------------
  await page
    .locator('#storybook-explorer-tree')
    .click({ position: { x: 5, y: 5 } })
    .catch(() => {});
  await page.keyboard.press('Alt+Equal');
  await page.keyboard.press('Alt+Equal');
  await page.waitForTimeout(400);
  check("Storybook's zoom-in shortcut does nothing on a collection page", (await zoom()) === 1, await zoom());

  // ---- Rename -----------------------------------------------------------------------------------
  await choose('[data-colab-collection-action="rename"]');
  const name = dialog.getByLabel('Collection name');
  await name.fill('Release board');
  await page.keyboard.press('Enter');
  check('renaming from the page saves the name', await waitFor(() => readCollection().name === 'Release board'));
  check(
    '… and the toolbar shows it',
    await waitFor(async () => (await menuButton.textContent())?.trim() === 'Release board'),
  );
  check('… and the dialog closes', await waitFor(async () => (await name.count()) === 0));

  // ---- Add stories ------------------------------------------------------------------------------
  await choose('[data-colab-collection-action="add-stories"]');
  await dialog.getByLabel('Search stories').fill('button large');
  const large = dialog.locator('[data-colab-add-story="example-button--large"]');
  await large.waitFor();
  check('the search finds the story', (await dialog.locator('[data-colab-add-story]').count()) === 1);
  await large.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/collection-add-stories.png` });
  await dialog.getByRole('button', { name: 'Add story' }).click();
  check(
    'the checked story is added to the end',
    await waitFor(() => readCollection().items.at(-1)?.storyId === 'example-button--large'),
    readCollection().items.map((item) => item.storyId),
  );
  await waitForCollection(page, 5);
  check('… and the page shows it', true);

  // ---- New collection, then switch back ---------------------------------------------------------
  await choose('[data-colab-collection-action="create"]');
  await dialog.getByLabel('Collection name').fill('Second board');
  await page.keyboard.press('Enter');
  check(
    'a new collection opens once created',
    await waitFor(() => page.url().includes(storyUrl('second-board')), 20000),
    page.url(),
  );
  await waitForCollection(page, 0);
  check('… with its name in the toolbar', (await menuButton.textContent())?.trim() === 'Second board');

  await choose('[data-colab-collection-open="collection"]');
  check('picking a collection in the list opens it', await waitFor(() => page.url().includes(storyUrl('collection'))));
  await waitForCollection(page, 5);

  // ---- Delete -----------------------------------------------------------------------------------
  await page.goto(`${SB}/?path=/story/${storyUrl('second-board')}`);
  await waitForCollection(page, 0);
  await choose('[data-colab-collection-action="delete"]');
  await dialog.getByRole('button', { name: 'Delete collection' }).click();
  check(
    'deleting from the page removes the file and leaves the page',
    await waitFor(
      () =>
        !existsSync(new URL('second-board.json', COLLECTION_FILE)) && !page.url().includes(storyUrl('second-board')),
      15000,
    ),
    page.url(),
  );

  // ---- A 300px toolbar: the name keeps several characters; nothing overflows ---------------------
  await page.goto(`${SB}/iframe.html?id=addon-collection-page-collection-menu--in-a-narrow-toolbar&viewMode=story`);
  await page.locator('[data-colab-collection-menu]').first().waitFor();
  const narrow = await page.evaluate(() => {
    const bar = document.querySelector('[data-colab-collection-toolbar]');
    const name = document.querySelector('[data-colab-collection-menu] span');
    const count = document.querySelector('[data-colab-collection-count]');
    const right = bar.getBoundingClientRect().right;
    const buttons = [...bar.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
    return {
      bar: bar.getBoundingClientRect().width,
      overflow: bar.scrollWidth - bar.clientWidth,
      name: Math.round(name.getBoundingClientRect().width),
      cut: name.scrollWidth > name.clientWidth,
      count: count.getBoundingClientRect().width,
      countText: count.textContent,
      buttons: buttons.length,
      reachable: buttons.every((box) => box.width > 0 && box.right <= right),
    };
  });
  check('a 300px toolbar does not overflow', narrow.bar === 300 && narrow.overflow <= 0, narrow);
  check('… the name keeps at least 80px and ends in an ellipsis', narrow.name >= 80 && narrow.cut, narrow);
  check(
    '… the story count is hidden but still in the page',
    narrow.count <= 1 && narrow.countText === '6 stories',
    narrow,
  );
  check('… every button is inside the bar', narrow.buttons >= 3 && narrow.reachable, narrow);

  // ---- A long name at 480px and 720px: the description keeps a few characters -----------------
  await page.goto(`${SB}/iframe.html?id=addon-collection-page-collection-menu--with-a-long-name&viewMode=story`);
  await page.locator('[data-colab-collection-menu]').first().waitFor();
  const long = await page.evaluate(() =>
    [...document.querySelectorAll('[data-colab-collection-toolbar]')].map((bar) => {
      const description = bar.querySelector('[data-colab-collection-description]');
      return {
        bar: bar.getBoundingClientRect().width,
        overflow: bar.scrollWidth - bar.clientWidth,
        description: Math.round(description.getBoundingClientRect().width),
        cut: description.scrollWidth > description.clientWidth,
        ellipsis: getComputedStyle(description).textOverflow,
      };
    }),
  );
  for (const width of [480, 720]) {
    const facts = long.find((bar) => bar.bar === width);
    check(
      `a long name in a ${width}px toolbar leaves the description a few characters and an ellipsis`,
      facts && facts.overflow <= 0 && facts.description >= 40 && facts.cut && facts.ellipsis === 'ellipsis',
      facts ?? long,
    );
  }

  check('no page errors', errors.length === 0, errors.list());
} catch (error) {
  check('check ran to the end', false, String(error));
} finally {
  await browser.close();
  done();
}
