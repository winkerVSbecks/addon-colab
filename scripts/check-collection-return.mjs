// Going from a collection to a story and back (issue #38):
// - the page comes back without reloading: the collection shows at once, the story frames that had
//   rendered are the same documents (not booted again), and the pan and zoom are where they were, also
//   when they were changed on the tab's first visit (#69);
// - while a story is shown, the kept page is hidden and inert: nothing of it shows or takes the
//   pointer, and its keys (C, J, K, Space) do nothing on the story's page;
// - a change to the collection file while a story is shown is on the page when you come back;
// - opening another collection replaces the kept page, and it comes back to the first one loaded fresh.
// Prints how long the return took (`return: N ms`), next to a first visit for comparison.
// Run with `pnpm check:browser collection-return`.
import { writeFileSync } from 'node:fs';

import { COLLECTION_FILE, COLLECTION_URL, SB, STORIES, check, done, launch, readCollection } from './collection-lib.mjs';

const COLLECTION_ROW = 'colab-collection-collection--collection';
const STORY_ROW = 'example-button--primary';
const OTHER_ID = 'other';
const OTHER_FILE = new URL(`${OTHER_ID}.json`, COLLECTION_FILE);

function collectionFile(id, storyIds) {
  return {
    schemaVersion: 3,
    id,
    name: id === OTHER_ID ? 'Other' : 'Collection',
    view: 'canvas',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    items: storyIds.map((storyId, index) => ({ id: `item-${index}`, storyId })),
    threads: [],
  };
}

async function write(url, value) {
  writeFileSync(url, JSON.stringify(value, null, 2) + '\n');
  await new Promise((resolve) => setTimeout(resolve, 800));
}

/** The collection page's state in the preview: visible page, items, ready frames, and the canvas view. */
const pageState = (page) =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
    const pages = [...(doc?.querySelectorAll('[data-colab-collection]') ?? [])];
    const visible = pages.filter((el) => !el.closest('[data-colab-parked]'));
    const shown = visible[0];
    const frames = [...(shown?.querySelectorAll('[data-story-frame]') ?? [])];
    const canvas = shown?.querySelector('[data-colab-canvas]');
    return {
      pages: pages.length,
      visible: visible.length,
      items: shown?.querySelectorAll('[data-colab-item]').length ?? 0,
      ready: frames.filter((frame) => frame.getAttribute('data-story-frame-status') === 'ready').length,
      transform: canvas?.firstElementChild?.getAttribute('style') ?? null,
    };
  });

/** Marks every story frame's document, to tell later whether it was booted again. */
const markFrames = (page) =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    let marked = 0;
    for (const iframe of doc.querySelectorAll('[data-story-frame-iframe]')) {
      if (iframe.contentWindow) {
        iframe.contentWindow.__colabReturnMark = true;
        marked += 1;
      }
    }
    return marked;
  });

const markedFrames = (page) =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return [...doc.querySelectorAll('[data-colab-collection] [data-story-frame-iframe]')].filter(
      (iframe) => iframe.contentWindow?.__colabReturnMark === true,
    ).length;
  });

/** Waits until the visible page has `items` items and at least `ready` rendered frames; returns ms taken. */
async function waitForPage(page, { items, ready }, timeout = 30000) {
  const started = Date.now();
  await page.waitForFunction(
    ([n, r]) => {
      const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
      const shown = [...(doc?.querySelectorAll('[data-colab-collection]') ?? [])].find(
        (el) => !el.closest('[data-colab-parked]'),
      );
      if (!shown) return false;
      if (shown.querySelectorAll('[data-colab-item]').length !== n) return false;
      const frames = [...shown.querySelectorAll('[data-story-frame]')];
      return frames.filter((frame) => frame.getAttribute('data-story-frame-status') === 'ready').length >= r;
    },
    [items, ready],
    { timeout, polling: 16 },
  );
  return Date.now() - started;
}

/** Waits until the preview shows the plain story (the collection page hidden or gone). */
async function waitForStory(page) {
  await page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
      if (!doc?.body?.classList.contains('sb-show-main')) return false;
      if (!doc.querySelector('#storybook-root button')) return false;
      return [...doc.querySelectorAll('[data-colab-collection]')].every((el) => el.closest('[data-colab-parked]'));
    },
    null,
    { timeout: 30000 },
  );
}

/** Selects an entry without reloading the page, with the event a story frame's title sends from the preview. */
const open = (page, storyId) =>
  page.evaluate(
    (id) =>
      document
        .querySelector('#storybook-preview-iframe')
        .contentWindow.__STORYBOOK_ADDONS_CHANNEL__.emit('selectStory', { storyId: id }),
    storyId,
  );

/** Waits until Storybook's index has the entry, then a moment for the manager to load it. */
async function waitForEntry(page, storyId) {
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    const index = await fetch(`${SB}/index.json`).then((response) => response.json(), () => null);
    if (index?.entries?.[storyId]) return page.waitForTimeout(1000);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`${storyId} never reached the index`);
}

const STORY_IDS = STORIES.slice(0, 6);

const { browser, page, errors } = await launch();
try {
  await write(COLLECTION_FILE, collectionFile('collection', STORY_IDS));

  // First visit: everything loads.
  await page.goto(`${SB}/?path=/story/${STORY_ROW}`);
  await waitForStory(page);
  await waitForEntry(page, COLLECTION_ROW);
  let started = Date.now();
  await open(page, COLLECTION_ROW);
  await waitForPage(page, { items: STORY_IDS.length, ready: 1 });
  // Every story near the view has rendered.
  await page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const frames = [...doc.querySelectorAll('[data-story-frame]')];
      return frames.every((frame) => ['ready', 'idle', 'missing', 'error'].includes(frame.getAttribute('data-story-frame-status')));
    },
    null,
    { timeout: 30000, polling: 16 },
  );
  const firstVisit = Date.now() - started;
  // Move the camera away from the first-visit fit, so coming back has a view of its own to keep
  // (#69: Back used to return at 100% on a tab's first visit).
  const preview = page.frameLocator('#storybook-preview-iframe');
  const fitted = (await pageState(page)).transform;
  await preview.locator('[data-colab-zoom="out"]').click();
  await preview.locator('[data-colab-canvas]').focus();
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.waitForTimeout(500);
  const before = await pageState(page);
  const marked = await markFrames(page);
  console.log(`  first visit: ${firstVisit} ms (${before.ready} frames rendered)`);
  check('the camera moved off the first-visit fit', before.transform !== fitted, { fitted, moved: before.transform });
  check('the first visit renders the stories in view', before.ready > 0 && marked >= before.ready, { before, marked });

  // To a story: the kept page is hidden and inert.
  await open(page, STORY_ROW);
  await waitForStory(page);
  const onStory = await page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const parked = doc.querySelector('[data-colab-parked]');
    const style = parked ? doc.defaultView.getComputedStyle(parked) : null;
    const button = doc.querySelector('#storybook-root button');
    const box = button.getBoundingClientRect();
    const hit = doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const keys = ['c', 'j', 'k', ' '].map((key) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      doc.body.dispatchEvent(event);
      doc.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
      return event.defaultPrevented;
    });
    return {
      parked: !!parked,
      visibility: style?.visibility,
      inert: parked?.inert ?? null,
      hitsStory: button.contains(hit),
      keysTaken: keys,
    };
  });
  check('on a story the collection page is kept, hidden and inert', onStory.parked && onStory.visibility === 'hidden' && onStory.inert === true, onStory);
  check('the story takes the pointer, not the kept page', onStory.hitsStory, onStory);
  check("the kept page's keys do nothing on the story's page", onStory.keysTaken.every((taken) => !taken), onStory.keysTaken);

  // Back: instant, same frames, same view.
  started = Date.now();
  await open(page, COLLECTION_ROW);
  const returned = await waitForPage(page, { items: STORY_IDS.length, ready: before.ready });
  const back = Date.now() - started;
  const after = await pageState(page);
  const sameFrames = await markedFrames(page);
  console.log(`  return: ${back} ms to all ${before.ready} rendered frames (${returned} ms after the click landed)`);
  check('coming back shows the rendered stories without reloading them', sameFrames >= before.ready, { sameFrames, before: before.ready });
  check('coming back keeps the pan and zoom', after.transform === before.transform, { before: before.transform, after: after.transform });
  check('coming back is much faster than the first visit', back < firstVisit / 2 || back < 400, { back, firstVisit });
  check('one collection page, visible', after.pages === 1 && after.visible === 1, after);

  // A change while away is there on return.
  await open(page, STORY_ROW);
  await waitForStory(page);
  await write(COLLECTION_FILE, collectionFile('collection', STORY_IDS.slice(0, 5)));
  await open(page, COLLECTION_ROW);
  await waitForPage(page, { items: 5, ready: 1 });
  check('a change made while a story was shown is on the page', readCollection().items.length === 5 && (await pageState(page)).items === 5);

  // Another collection replaces the kept page.
  await write(OTHER_FILE, collectionFile(OTHER_ID, STORY_IDS.slice(0, 2)));
  const otherRow = `colab-collection-${OTHER_ID}--collection`;
  await waitForEntry(page, otherRow);
  await markFrames(page);
  await open(page, otherRow);
  await waitForPage(page, { items: 2, ready: 1 });
  const onOther = await pageState(page);
  check('opening another collection shows only that one', onOther.pages === 1 && onOther.visible === 1 && onOther.items === 2, onOther);
  await open(page, COLLECTION_ROW);
  await waitForPage(page, { items: 5, ready: 1 });
  check('the first collection, no longer kept, loads fresh', (await markedFrames(page)) === 0);

  check('no page errors', errors.length === 0, errors.list());
} finally {
  await browser.close();
  done();
}
