// Adding stories to the collection page:
// - by dragging a story row from Storybook's sidebar onto the canvas (real native drag, manager →
//   preview iframe): it lands where it is dropped (its title bar under the pointer), at the end of the
//   list, without navigating and without moving the other stories;
// - by "Add to collection" in the manager toolbar: appended at the end, and the notification opens the
//   collection, which shows it;
// - a collection cannot be added to a collection.
// Run with `pnpm check:browser collection-add`.
import {
  boxInPage,
  check,
  COLLECTION_URL,
  done,
  itemIds,
  launch,
  mouseDrag,
  readCollection,
  SB,
  sidebarGrab,
  waitForCollection,
  waitForIds,
  writeCollection,
} from './collection-lib.mjs';
import { waitForFramesReady } from './comments-lib.mjs';

await writeCollection({ view: 'rows' });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 4);

const row = (id) => page.locator(`[role="row"][data-item-id="${id}"]`);
const positions = () =>
  page.evaluate(() =>
    Object.fromEntries(
      [
        ...document.querySelector('#storybook-preview-iframe').contentDocument.querySelectorAll('[data-colab-item]'),
      ].map((el) => [el.getAttribute('data-colab-item'), el.getAttribute('data-colab-position')]),
    ),
  );

// Drop on an empty part of the canvas: right of the stories (Rows keeps them in one column).
// Stories move down as those above them are measured, which on a slow machine takes longer than any fixed wait.
await waitForFramesReady(page);
let shownBefore;
for (let same = 0; same < 10; ) {
  const now = await positions();
  same = JSON.stringify(now) === JSON.stringify(shownBefore) ? same + 1 : 0;
  shownBefore = now;
  await page.waitForTimeout(50);
}
const area = await boxInPage(page, '[data-colab-canvas]');
const column = await boxInPage(page, '[data-colab-item="item-0"]');
const at = { x: Math.min(column.x + column.width + 200, area.x + area.width - 200), y: area.y + 120 };
let before = itemIds();
const source = await sidebarGrab(page, 'example-button', 'example-button--small');
await mouseDrag(page, source, at);
let after = readCollection().items;
let added = after.find((item) => !before.includes(item.id));
check('a sidebar story dropped on the canvas is added', added?.storyId === 'example-button--small', after);
check(
  '… at the end of the list',
  after.at(-1)?.id === added?.id,
  after.map((i) => i.storyId),
);
check('… and dragging did not navigate', page.url().includes('colab-collection-collection--collection'), page.url());
await waitForIds(
  page,
  after.map((item) => item.id),
  5000,
).catch(() => undefined);
await page.waitForTimeout(500);
const frame = added && (await boxInPage(page, `[data-colab-item="${added.id}"] [data-story-frame] > header`));
check(
  '… where it was dropped: its title bar is under the pointer',
  !!frame && at.x >= frame.x && at.x <= frame.x + frame.width && at.y >= frame.y && at.y <= frame.y + frame.height,
  { at, frame },
);
check(
  '… and the other stories stay where they were, now saved there',
  after.every((item) => item.id === added?.id || `${item.position?.x},${item.position?.y}` === shownBefore[item.id]),
  { after, shownBefore },
);

// A collection row is not a drag source, and a forged drop of one is refused with a message.
check(
  'a collection row in the sidebar is not draggable',
  (await row('colab-collection-collection--collection').getAttribute('draggable')) !== 'true',
);
const count = readCollection().items.length;
await page.evaluate(() => {
  const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
  const target = doc.querySelector('[data-colab-canvas]');
  const data = new doc.defaultView.DataTransfer();
  data.setData('application/x-storybook-story', 'colab-collection-collection--collection');
  const r = target.getBoundingClientRect();
  const init = { dataTransfer: data, bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 40 };
  target.dispatchEvent(new doc.defaultView.DragEvent('dragover', init));
  target.dispatchEvent(new doc.defaultView.DragEvent('drop', init));
});
await page.waitForTimeout(600);
const notice = await page.evaluate(
  () =>
    document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-notice]')
      ?.textContent ?? '',
);
check(
  'dropping a collection shows a message and adds nothing',
  notice.includes("can't be added") && readCollection().items.length === count,
  notice,
);

// Add to collection, from the toolbar of an open story.
check(
  'no "Add to collection" button on a collection page',
  (await page.getByRole('switch', { name: 'Add to collection' }).count()) === 0,
);
before = itemIds();
await page.goto(`${SB}/?path=/story/example-page--logged-in`);
await page.getByRole('switch', { name: 'Add to collection' }).click();
await page.getByRole('button', { name: /^Collection/ }).click();
await page.waitForTimeout(800);
after = readCollection().items;
added = after.find((item) => !before.includes(item.id));
check('Add to collection adds the open story', added?.storyId === 'example-page--logged-in', after);
check(
  '… at the end of the list',
  after.at(-1)?.id === added?.id,
  after.map((i) => i.storyId),
);
const notification = page.getByText('Added to Collection');
check('a confirmation notification is shown', await notification.isVisible());
await notification.click();
await page.waitForURL(/colab-collection-collection--collection/, { timeout: 5000 }).catch(() => undefined);
check('clicking it opens the collection', page.url().includes('colab-collection-collection--collection'), page.url());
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
