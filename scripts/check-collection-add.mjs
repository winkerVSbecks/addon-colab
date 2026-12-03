// Adding stories to the collection page:
// - by dragging a story row from Storybook's sidebar onto the page (real native drag, manager →
//   preview iframe): it lands where it is dropped, in grid and in rows, without navigating;
// - by "Add to canvas" in the manager toolbar: appended at the end, without a placement, and the
//   notification opens the canvas, which shows it;
// - a canvas cannot be added to a canvas.
// Run with `pnpm check:browser collection-add`.
import {
  CANVAS_URL,
  SB,
  boxInPage,
  check,
  done,
  itemIds,
  launch,
  mouseDrag,
  readCanvas,
  waitForCollection,
  waitForIds,
  writeCanvas,
} from './collection-lib.mjs';

await writeCanvas({ view: 'grid' });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(CANVAS_URL);
await waitForCollection(page, 4);

const row = (id) => page.locator(`[role="row"][data-item-id="${id}"]`);
async function expand(component, story) {
  if ((await row(component).getAttribute('aria-expanded')) !== 'true') await row(component).click();
  await row(story).waitFor();
}

/** Drags a sidebar story to the left edge (grid) or top edge (rows) of the item at `index`. */
async function dropStory(storyId, component, index, view) {
  await expand(component, storyId);
  const source = await row(storyId).boundingBox();
  const target = await boxInPage(page, `[data-colab-item="item-${index}"] [data-status]`);
  const at =
    view === 'grid'
      ? { x: target.x + 10, y: target.y + target.height / 2 }
      : { x: target.x + target.width / 2, y: target.y + 10 };
  await mouseDrag(page, { x: source.x + source.width - 44, y: source.y + source.height / 2 }, at);
}

// Grid: drop onto the left part of the second card → inserted before it (index 1).
let before = itemIds();
await dropStory('example-button--small', 'example-button', 1, 'grid');
let after = readCanvas().items;
let added = after.find((item) => !before.includes(item.id));
check('grid: a sidebar story dropped on the page is added', added?.storyId === 'example-button--small', after);
check(
  '… where it was dropped (before the second card)',
  after[1]?.id === added?.id,
  after.map((i) => i.storyId),
);
check('… without a placement', added && !('placement' in added), added);
check('… and dragging did not navigate', page.url().includes('colab-canvas-collection--canvas'), page.url());
await waitForIds(
  page,
  after.map((item) => item.id),
  5000,
).catch(() => undefined);
let shown = await page.evaluate(
  (id) =>
    document
      .querySelector('#storybook-preview-iframe')
      .contentDocument.querySelector(`[data-colab-item="${id}"] [data-story-frame]`)
      ?.getAttribute('data-story-frame') ?? null,
  added?.id,
);
check('… and its frame shows on the page', shown === 'example-button--small', shown);

// Rows: drop onto the top part of the third row → inserted before it.
await page.frameLocator('#storybook-preview-iframe').locator('[data-colab-view="rows"]').click();
await page.waitForTimeout(1500);
before = itemIds();
const third = before[2];
await dropStory('example-header--logged-out', 'example-header', Number(third.replace('item-', '')), 'rows');
after = readCanvas().items;
added = after.find((item) => !before.includes(item.id));
check('rows: a sidebar story dropped on the page is added', added?.storyId === 'example-header--logged-out', after);
check(
  '… before the row it was dropped on',
  after[2]?.id === added?.id,
  after.map((i) => i.storyId),
);

// A canvas row is not a drag source, and a forged drop of one is refused with a message.
check(
  'a canvas row in the sidebar is not draggable',
  (await row('colab-canvas-collection--canvas').getAttribute('draggable')) !== 'true',
);
const count = readCanvas().items.length;
await page.evaluate(() => {
  const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
  const target = doc.querySelector('[data-colab-collection-scroller]');
  const data = new doc.defaultView.DataTransfer();
  data.setData('application/x-storybook-story', 'colab-canvas-collection--canvas');
  const r = target.getBoundingClientRect();
  const init = { dataTransfer: data, bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 40 };
  target.dispatchEvent(new doc.defaultView.DragEvent('dragover', init));
  target.dispatchEvent(new doc.defaultView.DragEvent('drop', init));
});
await page.waitForTimeout(600);
const notice = await page.evaluate(
  () =>
    document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-board-notice]')
      ?.textContent ?? '',
);
check(
  'dropping a canvas shows a message and adds nothing',
  notice.includes("can't be added") && readCanvas().items.length === count,
  notice,
);

// Add to canvas, from the toolbar of an open story.
check(
  'no "Add to canvas" button on a canvas page',
  (await page.getByRole('switch', { name: 'Add to canvas' }).count()) === 0,
);
before = itemIds();
await page.goto(`${SB}/?path=/story/example-page--logged-in`);
await page.getByRole('switch', { name: 'Add to canvas' }).click();
await page.getByRole('button', { name: /^Collection/ }).click();
await page.waitForTimeout(800);
after = readCanvas().items;
added = after.find((item) => !before.includes(item.id));
check('Add to canvas adds the open story', added?.storyId === 'example-page--logged-in', after);
check(
  '… at the end of the list',
  after.at(-1)?.id === added?.id,
  after.map((i) => i.storyId),
);
check('… without a placement', added && !('placement' in added), added);
const notification = page.getByText('Added to Collection');
check('a confirmation notification is shown', await notification.isVisible());
await notification.click();
await page.waitForURL(/colab-canvas-collection--canvas/, { timeout: 5000 }).catch(() => undefined);
check('clicking it opens the canvas', page.url().includes('colab-canvas-collection--canvas'), page.url());
await waitForCollection(page, after.length);
const ids = await waitForIds(
  page,
  after.map((item) => item.id),
  5000,
).then(
  () => true,
  () => false,
);
check('… which shows the added story last', ids);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
