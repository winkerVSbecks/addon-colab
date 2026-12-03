// Removing and reordering on the collection page:
// - the remove button in a frame's header removes the story from the file; Undo puts it back where it was;
// - dragging a frame's grip reorders it, in grid and in rows, and saves the order;
// - the grip's arrow keys move a frame one place;
// - a moved frame's story does not reload (its iframe stays the same document).
// Run with `pnpm check:browser collection-edit`.
import {
  COLLECTION_URL,
  boxInPage,
  check,
  done,
  itemIds,
  launch,
  mouseDrag,
  shownIds,
  waitForCollection,
  waitForIds,
  writeCollection,
} from './collection-lib.mjs';

await writeCollection({ view: 'grid' });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 4);
const preview = page.frameLocator('#storybook-preview-iframe');

// Remove, then Undo.
await preview.locator('[data-colab-item="item-1"] [data-story-frame] button[aria-label="Remove"]').click();
await page.waitForTimeout(800);
check(
  'the remove button takes the story out of the file',
  JSON.stringify(itemIds()) === '["item-0","item-2","item-3"]',
  itemIds(),
);
check('… and off the page', (await shownIds(page)).join() === 'item-0,item-2,item-3', await shownIds(page));
const undo = preview.locator('[data-colab-notice-action]');
check('a notice offers Undo', (await undo.textContent()) === 'Undo');
await undo.click();
await page.waitForTimeout(800);
check(
  'Undo puts it back in the same place',
  JSON.stringify(itemIds()) === '["item-0","item-1","item-2","item-3"]',
  itemIds(),
);
await waitForIds(page, ['item-0', 'item-1', 'item-2', 'item-3'], 5000).catch(() => undefined);
check('… on the page too', (await shownIds(page)).join() === 'item-0,item-1,item-2,item-3', await shownIds(page));
await waitForCollection(page, 4);

/** Marks each loaded story iframe's window, to tell later whether it was reloaded. */
const mark = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    for (const item of doc.querySelectorAll('[data-colab-item]')) {
      const win = item.querySelector('iframe')?.contentWindow;
      if (win) win.__colabMark = item.getAttribute('data-colab-item');
    }
  });
const marked = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((item) => [
        item.getAttribute('data-colab-item'),
        item.querySelector('iframe')?.contentWindow?.__colabMark ?? null,
      ]),
    );
  });

/** Drags item `id`'s grip to the start (grid: left edge; rows: top edge) of item `targetId`'s body. */
async function dragGrip(id, targetId, view, { after = false } = {}) {
  const grip = await boxInPage(page, `[data-colab-item="${id}"] [data-colab-item-grip]`);
  const target = await boxInPage(page, `[data-colab-item="${targetId}"] [data-status]`);
  const at =
    view === 'grid'
      ? { x: after ? target.x + target.width - 10 : target.x + 10, y: target.y + target.height / 2 }
      : { x: target.x + target.width / 2, y: after ? target.y + target.height - 10 : target.y + 10 };
  await mouseDrag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, at);
}

// Grid: drag the last card before the first.
await page.waitForTimeout(1500);
await mark();
const before = await marked();
await dragGrip('item-3', 'item-0', 'grid');
check('grid: dragging a grip reorders and saves', itemIds().join() === 'item-3,item-0,item-1,item-2', itemIds());
await waitForIds(page, ['item-3', 'item-0', 'item-1', 'item-2'], 5000).catch(() => undefined);
check(
  '… the page shows the new order',
  (await shownIds(page)).join() === 'item-3,item-0,item-1,item-2',
  await shownIds(page),
);
const kept = await marked();
check(
  '… and no story reloaded',
  Object.entries(before).every(([id, value]) => value === null || kept[id] === value),
  { before, after: kept },
);

// Grid: drag the first card after the last.
await dragGrip('item-3', 'item-2', 'grid', { after: true });
check(
  'grid: dragging to after the last card moves it to the end',
  itemIds().join() === 'item-0,item-1,item-2,item-3',
  itemIds(),
);

// Rows.
await preview.locator('[data-colab-view="rows"]').click();
await page.waitForTimeout(1500);
await dragGrip('item-0', 'item-2', 'rows');
check(
  'rows: dragging a grip onto the top of a row puts it before that row',
  itemIds().join() === 'item-1,item-0,item-2,item-3',
  itemIds(),
);
await waitForIds(page, ['item-1', 'item-0', 'item-2', 'item-3'], 5000).catch(() => undefined);
check(
  '… the page shows the new order',
  (await shownIds(page)).join() === 'item-1,item-0,item-2,item-3',
  await shownIds(page),
);

// Dropping a frame where it already is changes nothing.
await dragGrip('item-0', 'item-0', 'rows');
check(
  'dropping a frame on its own place changes nothing',
  itemIds().join() === 'item-1,item-0,item-2,item-3',
  itemIds(),
);

// Keyboard: the grip's arrow keys.
await preview.locator('[data-colab-item="item-0"] [data-colab-item-grip]').focus();
await page.keyboard.press('ArrowUp');
await page.waitForTimeout(600);
check(
  'ArrowUp on a grip moves the story one place earlier',
  itemIds().join() === 'item-0,item-1,item-2,item-3',
  itemIds(),
);
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(800);
check('ArrowDown twice moves it two places later', itemIds().join() === 'item-1,item-2,item-0,item-3', itemIds());
const focused = await page.evaluate(
  () =>
    document
      .querySelector('#storybook-preview-iframe')
      .contentDocument.activeElement?.closest('[data-colab-item]')
      ?.getAttribute('data-colab-item') ?? null,
);
check('… and the grip keeps focus', focused === 'item-0', focused);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
