// Changes made elsewhere show on an open collection page within 2 seconds, without a reload:
// - a story added and one removed in another tab (through the collection store, as an MCP agent does);
// - a story added and a reorder made by editing the file on disk (a person, git);
// - the stories arranged in another tab;
// - the story frames already on the page are not reloaded by those saves (each story iframe's
//   window is marked and the marks must survive; see 415e2de).
// Run with `pnpm check:browser collection-external`.
import { writeFileSync } from 'node:fs';

import {
  arrange,
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  itemIds,
  launch,
  readCollection,
  waitForCollection,
  waitForIds,
  writeCollection,
} from './collection-lib.mjs';

const LIMIT = 2000;

await writeCollection({ view: 'grid' });
const { browser, context, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 4);
// Marks the page, to tell later whether it reloaded.
const markPage = () =>
  page.evaluate(() => {
    window.__colabPageMark = 1;
    document.querySelector('#storybook-preview-iframe').contentWindow.__colabPageMark = 1;
  });
const pageKept = () =>
  page.evaluate(
    () =>
      window.__colabPageMark === 1 &&
      document.querySelector('#storybook-preview-iframe').contentWindow.__colabPageMark === 1,
  );
await markPage();
// Marks each story iframe's window; a reloaded frame loses its mark.
const markFrames = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    for (const iframe of doc.querySelectorAll('[data-colab-item] iframe[data-story-frame-iframe]')) {
      iframe.contentWindow.__colabFrameMark = iframe.closest('[data-colab-item]').getAttribute('data-colab-item');
    }
  });
const frameMarks = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((item) => [
        item.getAttribute('data-colab-item'),
        item.querySelector('iframe[data-story-frame-iframe]')?.contentWindow?.__colabFrameMark ?? null,
      ]),
    );
  });
// Every frame booted (and rendered) before marking, so a slow boot is not taken for a reload.
await page.waitForFunction(
  () =>
    [
      ...document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelectorAll('[data-colab-item] [data-story-frame]'),
    ].every((frame) => frame.getAttribute('data-story-frame-status') === 'ready'),
  null,
  { timeout: 30000 },
);
await markFrames();

// Another tab in the same collection.
const other = await context.newPage();
await other.goto(COLLECTION_URL);
await waitForCollection(other, 4);
const otherPreview = other.frameLocator('#storybook-preview-iframe');

// Removed in the other tab.
let started = Date.now();
await otherPreview.locator('[data-colab-item="item-2"] [data-story-frame] [data-story-frame-menu]').click();
await otherPreview.getByRole('menuitem', { name: 'Delete' }).click();
let took = await waitForIds(page, ['item-0', 'item-1', 'item-3'], LIMIT).then(
  () => Date.now() - started,
  () => null,
);
check(`a story removed in another tab disappears within ${LIMIT}ms`, took !== null, took);
console.log(`       (${took}ms)`);

// Added in the other tab (through the store, as the agent's MCP tools do).
started = Date.now();
await other.evaluate(async () => {
  const preview = document.querySelector('#storybook-preview-iframe').contentWindow;
  const channel = preview.__STORYBOOK_ADDONS_CHANNEL__;
  const id = `check-${Math.random().toString(36).slice(2)}`;
  const body = {
    op: 'addItems',
    args: { collectionId: 'collection', items: [{ storyId: 'example-page--logged-in' }] },
  };
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer from the collection store')), 5000);
    const onResponse = (response) => {
      if (response?.id !== id) return;
      clearTimeout(timer);
      channel.off('addon-colab/collection-response', onResponse);
      resolve();
    };
    channel.on('addon-colab/collection-response', onResponse);
    channel.emit('addon-colab/collection-request', { id, payload: JSON.stringify(body) });
  });
});
const added = itemIds().at(-1);
took = await waitForIds(page, ['item-0', 'item-1', 'item-3', added], LIMIT).then(
  () => Date.now() - started,
  () => null,
);
check(`a story added through the store appears within ${LIMIT}ms`, took !== null && added !== 'item-3', {
  took,
  added,
});
console.log(`       (${took}ms)`);

// Two saves later (a removal and an addition), the frames that were already there are the same
// documents: nothing reloaded them.
await page.waitForTimeout(1500);
const marks = await frameMarks();
check(
  'saves made elsewhere do not reload the story frames already on the page',
  ['item-0', 'item-1', 'item-3'].every((id) => marks[id] === id),
  marks,
);

// The stories arranged in the other tab.
started = Date.now();
await arrange(otherPreview, 'rows');
took = await page
  .waitForFunction(
    () =>
      document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-collection]')
        ?.getAttribute('data-colab-collection-arrangement') === 'rows',
    null,
    { timeout: LIMIT, polling: 50 },
  )
  .then(
    () => Date.now() - started,
    () => null,
  );
check(`stories arranged in another tab follow within ${LIMIT}ms`, took !== null, took);
await other.close();

// Edited on disk: a story added at the start, and two swapped.
const collection = readCollection();
collection.items = [
  { id: 'item-disk', storyId: 'example-button--large' },
  collection.items[1],
  collection.items[0],
  ...collection.items.slice(2),
];
const expected = collection.items.map((item) => item.id);
started = Date.now();
writeFileSync(COLLECTION_FILE, JSON.stringify(collection, null, 2) + '\n');
took = await waitForIds(page, expected, LIMIT).then(
  () => Date.now() - started,
  () => null,
);
check(`a story added and a reorder made on disk show within ${LIMIT}ms`, took !== null, took);
console.log(`       (${took}ms)`);

check('the page never reloaded', await pageKept());
check('no page errors', errors.length === 0, errors);
await browser.close();
done();
