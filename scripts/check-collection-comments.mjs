// Comments on elements inside story frames (src/collection-page/comments), the parts that need real input
// in a story's own page, or a saved file:
// - comment mode from the toolbar and with C, left with Escape, also while a Live story has focus;
// - the thread saved has the full element target (story id, title, story file, selector, HTML, text,
//   role, name), or where a press on a story's empty area was;
// - a Live story: comment mode takes the press (the story does not react); a look-alike "Delete"
//   (Row C of four) is told apart by its row; outside comment mode the story is used as usual; back
//   in it, the pin has followed Row C's button after a row above was removed, detaches when Row C is
//   filtered out and attaches again when it comes back;
// - a pin opens its thread in the sidebar (message, a reply saved to the file); Escape closes it;
// - after a reload every pin is back on its element.
// Highlights, thread counts and pin places in each layout are in CollectionComments.stories.tsx.
// Run with `pnpm check:browser collection-comments`.
import { COLLECTION_URL, check, done, launch, readCollection, waitForCollection } from './collection-lib.mjs';
import {
  commentMode,
  elementPinCheck,
  expectedPin,
  pinAt,
  pins,
  showItem,
  startThread,
  storyElement,
  waitForFramesReady,
  waitForPinState,
  writeCommentCollection,
} from './comments-lib.mjs';

const ITEMS = [
  { id: 'item-0', storyId: 'example-button--primary', viewport: { name: 'mobile1' } },
  { id: 'item-2', storyId: 'checks-comment-targets--right-edge', viewport: { width: 700 } },
  { id: 'item-3', storyId: 'checks-look-alikes--keyed-rows' },
];
const BUTTON = { selector: '#storybook-root button', text: 'Button' };
const rowDelete = (row) => ({ selector: `li:has(> span) button`, text: 'Delete', row });

await writeCommentCollection({ items: ITEMS, view: 'grid' });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');

/** The "Delete" button next to a row's label, in the keyed rows story. */
const deleteOf = (row) =>
  page.evaluate((row) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const story = doc.querySelector('[data-colab-item="item-3"] iframe').contentDocument;
    const li = [...story.querySelectorAll('li')].find((el) => el.querySelector('span')?.textContent === `Row ${row}`);
    const button = li?.querySelector('button');
    if (!button) return null;
    story.querySelectorAll('[data-check-target]').forEach((el) => el.removeAttribute('data-check-target'));
    button.setAttribute('data-check-target', '');
    return true;
  }, row);
const MARKED = { selector: '[data-check-target]' };

/** Every thread's pin is where it belongs: element pins on their element, story pins where pressed. */
async function allPinsInPlace(label, threads) {
  for (const { id, item, find, storyPoint } of threads) {
    await showItem(page, item);
    if (find) {
      if (find.row) await deleteOf(find.row);
      const result = await elementPinCheck(page, id, item, find.row ? MARKED : find);
      check(`${label}: the pin of ${find.text ?? find.selector} tracks the picked point`, result.ok, result);
    } else {
      const [pin] = await pins(page, id);
      const geo = await storyElement(page, item);
      const point = {
        x: geo.frame.left + (storyPoint.x - geo.frame.scrollX) * geo.frame.scale,
        y: geo.frame.top + (storyPoint.y - geo.frame.scrollY) * geo.frame.scale,
      };
      const expected = expectedPin(point, geo.body, geo.frame.scale);
      check(`${label}: the whole-story pin is where the story was pressed`, pinAt(pin, expected), { pin, expected });
    }
  }
}

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, ITEMS.length);
  await waitForFramesReady(page);

  // ---- Comment mode on and off -------------------------------------------------------------
  await preview.locator('[data-colab-collection-count]').click();
  await page.keyboard.press('c');
  check('C turns comment mode on', await commentMode(page));
  await page.keyboard.press('Escape');
  check('Escape leaves comment mode', !(await commentMode(page)));
  await preview.locator('[data-colab-comments-toggle]').press('c');
  check('C from the toolbar turns placement on', await commentMode(page));
  check(
    'the thread list stays off',
    (await preview.locator('[data-colab-comments-toggle]').getAttribute('aria-checked')) === 'false',
  );

  // ---- The target saved with a thread ----------------------------------------------------------
  const button = await storyElement(page, 'item-0', BUTTON);
  const t1 = await startThread(page, button.element, 'The primary button');
  const target = t1.thread.anchor.target;
  check('the composer says what the thread is about', t1.label === 'button “Button” in Button / Primary', t1.label);
  check(
    'the thread has the full element target',
    t1.thread.anchor.type === 'element' &&
      t1.thread.anchor.itemId === 'item-0' &&
      target.storyId === 'example-button--primary' &&
      target.title === 'Example/Button' &&
      target.importPath === './src/stories/Button.stories.ts' &&
      target.selector === 'button.storybook-button--primary' &&
      target.html.startsWith('<button') &&
      target.text === 'Button' &&
      target.role === 'button' &&
      target.name === 'Button',
    t1.thread.anchor,
  );
  const t1Pin = await elementPinCheck(page, t1.thread.id, 'item-0', BUTTON);
  check('its pin is on the button', t1Pin.ok, t1Pin);

  // ---- The whole story ------------------------------------------------------------------------
  const edge = await storyElement(page, 'item-2');
  // The story is drawn at its own height: its empty area is the padding around its content.
  const press = {
    x: (edge.body.left + edge.body.right) / 2,
    y: edge.body.top + 6 * edge.frame.scale,
  };
  const t3 = await startThread(page, press, 'The whole story');
  const storyPoint = { x: t3.thread.anchor.x, y: t3.thread.anchor.y };
  check(
    'a press on the empty area starts a thread on the whole story, with where it was pressed',
    t3.thread.anchor.type === 'story' &&
      t3.thread.anchor.storyId === 'checks-comment-targets--right-edge' &&
      Math.abs(edge.frame.left + storyPoint.x * edge.frame.scale - press.x) <= 1.5 &&
      Math.abs(edge.frame.top + storyPoint.y * edge.frame.scale - press.y) <= 1.5,
    { anchor: t3.thread.anchor, press, frame: edge.frame },
  );

  const threads = [
    { id: t1.thread.id, item: 'item-0', find: BUTTON },
    { id: t3.thread.id, item: 'item-2', storyPoint },
  ];
  await allPinsInPlace('once saved', threads);

  // ---- A Live story and look-alikes ----------------------------------------------------------
  await showItem(page, 'item-3');
  // Stories start Live.
  await page.waitForFunction(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const frame = doc.querySelector('[data-colab-item="item-3"] [data-story-frame]');
    return frame.hasAttribute('data-story-frame-live') && frame.getAttribute('data-story-frame-status') === 'ready';
  });
  await page.waitForTimeout(500);
  const rowCount = () =>
    page.evaluate(
      () =>
        document
          .querySelector('#storybook-preview-iframe')
          .contentDocument.querySelector('[data-colab-item="item-3"] iframe')
          .contentDocument.querySelectorAll('ul.rows > li').length,
    );
  const removeB = await storyElement(page, 'item-3', { selector: '[data-action="remove-b"]' });
  await page.mouse.click(removeB.element.x, removeB.element.y);
  await preview.locator('[data-colab-draft]').waitFor({ timeout: 5000 });
  check('comment mode takes the press on a live story: the story does not react', (await rowCount()) === 4);
  check(
    '…and the composer opens for the button pressed',
    (await preview.locator('[data-colab-draft] > span').first().textContent())?.startsWith('button “remove-b”'),
  );
  await preview.locator('[data-colab-cancel="thread"]').click();
  await preview.locator('[data-colab-draft]').waitFor({ state: 'detached' });

  await deleteOf('C');
  const rowC = await storyElement(page, 'item-3', MARKED);
  const t6 = await startThread(page, rowC.element, 'Live: delete row C');
  check(
    'the look-alike Delete is told apart by its row',
    t6.thread.anchor.target?.name === 'Delete' &&
      /^Row C\b/.test(t6.thread.anchor.target.context ?? '') &&
      t6.thread.anchor.target.lookAlikes === 4,
    t6.thread.anchor.target,
  );
  threads.push({ id: t6.thread.id, item: 'item-3', find: rowDelete('C') });
  await allPinsInPlace('Live', threads);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  if (await commentMode(page)) await preview.locator('[data-colab-comments-toggle]').press('c');
  check('comment mode is off', !(await commentMode(page)));
  const pressAction = async (name) => {
    const geo = await storyElement(page, 'item-3', { selector: `[data-action="${name}"]` });
    await page.mouse.click(geo.element.x, geo.element.y);
    await page.waitForTimeout(400);
  };
  /** The story changing by itself while Comments is on (a press there would start a comment). */
  const changeStory = (name) =>
    page.evaluate((name) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const story = doc.querySelector('[data-colab-item="item-3"] iframe').contentDocument;
      story.querySelector(`[data-action="${name}"]`).click();
    }, name);
  await pressAction('remove-b');
  check('outside comment mode the live story is used as usual', (await rowCount()) === 3);
  await page.keyboard.press('c');
  check('C in a live story that has focus turns comment mode on', await commentMode(page));
  await page.keyboard.press('Escape');
  check('…and Escape there leaves it', !(await commentMode(page)));
  // Pins show only while Comments is on.
  await page.keyboard.press('c');
  await waitForPinState(page, t6.thread.id, 'attached').catch(() => undefined);
  await deleteOf('C');
  const rowCMoved = await elementPinCheck(page, t6.thread.id, 'item-3', MARKED);
  check('the pin follows Row C’s Delete when the row above is removed', rowCMoved.ok, rowCMoved);
  await changeStory('only-d');
  await waitForPinState(page, t6.thread.id, 'detached').catch(() => undefined);
  const detached = (await pins(page, t6.thread.id))[0];
  const { frame, body } = await storyElement(page, 'item-3');
  const pointC = t6.thread.anchor.point;
  const fallback = {
    tipX: frame.left + (pointC.x - frame.scrollX) * frame.scale,
    // When filtering shortens the story below the picked point, keep it at the nearest edge.
    tipY: Math.min(body.bottom, frame.top + (pointC.y - frame.scrollY) * frame.scale),
  };
  check(
    'filtered to Row D, the detached pin stays at its original story point',
    detached?.state === 'detached' && pinAt(detached, fallback),
    { detached, fallback },
  );
  check('a detached pin says so', /element is gone/.test(detached?.label ?? ''), detached?.label);
  await changeStory('reset');
  await waitForPinState(page, t6.thread.id, 'attached').catch(() => undefined);
  await deleteOf('C');
  check('reset, the pin is back on Row C’s Delete', (await elementPinCheck(page, t6.thread.id, 'item-3', MARKED)).ok);

  // ---- Reading a thread from its pin -----------------------------------------------------------
  if (!(await commentMode(page))) await preview.locator('[data-colab-comments-toggle]').press('c');
  await showItem(page, 'item-0');
  await preview.locator(`[data-colab-pin="${t1.thread.id}"]`).click({ timeout: 5000 });
  await preview.locator('[data-colab-comments-toggle]').click();
  const card = preview.locator(`[data-colab-thread="${t1.thread.id}"]`);
  await card.waitFor({ timeout: 5000 });
  check('a pin opens its thread', (await card.textContent()).includes('The primary button'));
  await card.locator('[data-colab-composer="reply"]').fill('A reply from the pin');
  await card.locator('[data-colab-submit="reply"]').click();
  await card.locator('[data-colab-reply]').waitFor({ timeout: 5000 });
  const saved = readCollection().threads.find((thread) => thread.id === t1.thread.id);
  check(
    'a reply is saved and shown',
    saved?.replies?.[0]?.body === 'A reply from the pin' && saved.replies[0].author === 'user',
    saved,
  );
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached', timeout: 5000 });
  check('Escape closes the thread', true);

  // ---- After a reload ----------------------------------------------------------------------------
  await page.reload();
  await waitForCollection(page, ITEMS.length);
  await waitForFramesReady(page);
  if (!(await commentMode(page))) await preview.locator('[data-colab-comments-toggle]').press('c');
  // The pin opened the thread sidebar, which stays shown after the reload: the stories are
  // narrower, so the live story may be off screen (and unloaded) until it is scrolled to.
  await showItem(page, 'item-3');
  await deleteOf('C');
  await allPinsInPlace('after a reload', threads);

  check('no page errors', errors.length === 0, errors.list?.() ?? errors);
} finally {
  await browser.close();
}
done();
