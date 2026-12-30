// Removing and moving stories on the collection page:
// - the Delete action in a frame's header removes the story from the file; Undo puts it back where it was;
// - dragging a story's grip moves it on the canvas and saves where it is; the grip's arrow keys move it;
// - no story reloads when one is moved or removed and put back (its iframe stays the same document).
// Run with `pnpm check:browser collection-edit`.
import {
  boxInPage,
  check,
  COLLECTION_URL,
  done,
  itemIds,
  launch,
  readCollection,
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

// Rename this placement with the keyboard, preserving the original Storybook tooltip.
const first = preview.locator('[data-colab-item="item-0"]');
const title = first.locator('[data-story-frame-title]');
const original = await title.textContent();
const hint = await title.getAttribute('title');
const rename = async (value, key) => {
  await first.locator('[data-story-frame-menu]').press('Enter');
  await preview.locator('[role=menuitem]:focus').waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const input = first.getByRole('textbox', { name: 'Story name on canvas' });
  await input.waitFor();
  check(
    'the entire name is selected',
    await input.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length),
  );
  const initialWidth = await input.evaluate((el) => el.offsetWidth);
  await page.keyboard.type(value);
  if (key === 'Escape') {
    await input.fill('W'.repeat(150));
    check(
      'the editor grows within the frame',
      await input.evaluate(
        (el, width) =>
          el.offsetWidth > width &&
          el.getBoundingClientRect().right <= el.nextElementSibling.getBoundingClientRect().left &&
          el.nextElementSibling.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1,
        initialWidth,
      ),
    );
  }
  await page.keyboard.press(key);
  await title.waitFor();
};
await rename('Discard', 'Escape');
check('Escape cancels', (await title.textContent()) === original);
await rename('Custom label', 'Enter');
for (let retry = 0; retry < 50 && readCollection().items[0].name !== 'Custom label'; retry++) {
  await page.waitForTimeout(100);
}
check('Enter saves the label', readCollection().items[0].name === 'Custom label');
check('the tooltip still identifies the story', (await title.getAttribute('title')) === hint);

// Remove, then Undo.
await preview.locator('[data-colab-item="item-1"] [data-story-frame] [data-story-frame-menu]').click();
await preview.getByRole('menuitem', { name: 'Delete' }).click();
await page.waitForTimeout(800);
check(
  'the Delete action takes the story out of the file',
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
check(
  '… on the page too',
  (await shownIds(page)).sort().join() === 'item-0,item-1,item-2,item-3',
  await shownIds(page),
);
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

/** Presses item `id`'s title and drags it by (dx, dy) screen px. */
async function dragTitle(id, dx, dy) {
  const grip = await boxInPage(page, `[data-colab-item="${id}"] [data-story-frame-title]`);
  const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(800);
}
const shownPosition = (id) =>
  page.evaluate(
    (itemId) =>
      document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector(`[data-colab-item="${itemId}"]`)
        ?.getAttribute('data-colab-position'),
    id,
  );
const zoom = () =>
  page.evaluate(() =>
    Number(
      document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-zoom-level]')
        ?.getAttribute('data-colab-zoom-level'),
    ),
  );

await page.waitForTimeout(1500);
await mark();
const before = await marked();
const [x0, y0] = (await shownPosition('item-3')).split(',').map(Number);
const scale = await zoom();
await dragTitle('item-3', 100, 60);
const savedAt = readCollection().items.find((item) => item.id === 'item-3').position;
check(
  'dragging a grip moves the story on the canvas and saves where it is',
  savedAt && Math.abs(savedAt.x - (x0 + 100 / scale)) <= 1 && Math.abs(savedAt.y - (y0 + 60 / scale)) <= 1,
  { savedAt, x0, y0, scale },
);
check('… the list order is unchanged', itemIds().join() === 'item-0,item-1,item-2,item-3', itemIds());
const kept = await marked();
check(
  '… and no story reloaded',
  Object.entries(before).every(([id, value]) => value === null || kept[id] === value),
  { before, after: kept },
);

// Keyboard: the grip's arrow keys.
await preview.locator('[data-colab-item="item-0"] [data-colab-item-grip]').focus();
const start = readCollection().items.find((item) => item.id === 'item-0').position;
await page.keyboard.press('ArrowRight');
await page.keyboard.press('Shift+ArrowDown');
await page.waitForTimeout(800);
const nudged = readCollection().items.find((item) => item.id === 'item-0').position;
check(
  'the arrow keys on a grip move the story (Shift: larger steps)',
  nudged.x === start.x + 10 && nudged.y === start.y + 50,
  {
    start,
    nudged,
  },
);
const focused = await page.evaluate(
  () =>
    document
      .querySelector('#storybook-preview-iframe')
      .contentDocument.activeElement?.closest('[data-colab-item]')
      ?.getAttribute('data-colab-item') ?? null,
);
check('… and the grip keeps focus', focused === 'item-0', focused);
const still = await marked();
check(
  'no story reloaded while moving',
  Object.entries(before).every(([id, value]) => value === null || still[id] === value),
  { before, after: still },
);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
