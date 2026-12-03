// Comments on elements inside story frames (src/collection-page/comments), in every view:
// - comment mode from the toolbar and with C, left with Escape;
// - Grid (frozen frames, scaled down, at different viewports): the highlight sits on the element
//   under the pointer, a press opens the composer, and the thread saved has the 0.1.0 target (story
//   id, title, story file, selector, HTML, text, role, name); its pin sits on the element's
//   top-right corner;
// - a story that scrolls inside its frame: the wheel in comment mode scrolls the story, not the
//   page; an element scrolled into view can be pinned; its pin follows the story's scroll and is
//   dimmed at the edge while its element is scrolled away;
// - a press on a story's empty area starts a thread on the whole story, pinned where it was pressed;
// - every pin stays on its element after switching to Rows and Columns (other widths and scales, a
//   custom width, a centred row), and after resizing the window;
// - a live frame: comment mode takes the press (the story does not react); a look-alike "Delete"
//   (Row C of four) is told apart by its row; outside comment mode the story is used as usual, and
//   its pin follows Row C's button as rows are removed, detaches when Row C is filtered out and
//   attaches again when it comes back;
// - a pin opens its thread in the sidebar (message, a reply saved to the file); Escape closes it;
// - the frame header shows each story's open thread count;
// - after a reload every pin is back on its element;
// - Storybook's toolbar zoom at 50% and 200%: the highlight, picking and every pin hold in Grid, Rows
//   and Columns, grid fits more or fewer cards, and each view still scrolls inside the page;
// - light screenshots (hover, open thread) and a dark one with the composer open.
// Run with `pnpm check:browser collection-comments`.
import { join } from 'node:path';

import { COLLECTION_URL, check, done, launch, readCollection, waitForCollection } from './collection-lib.mjs';
import {
  commentMode,
  elementPinCheck,
  expectedPin,
  hoverBox,
  pinAt,
  pins,
  sameBox,
  scrollStory,
  showItem,
  startThread,
  storyElement,
  switchView,
  waitForFramesReady,
  waitForPinState,
  writeCommentCollection,
} from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const ITEMS = [
  { id: 'item-0', storyId: 'example-button--primary', viewport: { name: 'mobile1' } },
  { id: 'item-1', storyId: 'checks-comment-targets--tall-list' },
  { id: 'item-2', storyId: 'checks-comment-targets--right-edge', viewport: { width: 700 } },
  { id: 'item-3', storyId: 'checks-look-alikes--keyed-rows' },
  { id: 'item-4', storyId: 'example-header--logged-in', viewport: { name: 'tablet' } },
];
const BUTTON = { selector: '#storybook-root button', text: 'Button' };
const ITEM_20 = { selector: 'button', text: 'Open item 20' };
const RIGHT_EDGE = { selector: 'button', text: 'Right edge' };
const LOG_OUT = { selector: 'button', text: 'Log out' };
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
      check(
        `${label}: the pin of ${find.text ?? find.selector} is on its element's top-right corner`,
        result.ok,
        result,
      );
    } else {
      const [pin] = await pins(page, id);
      const geo = await storyElement(page, item);
      const point = {
        x: geo.frame.left + (storyPoint.x - geo.frame.scrollX) * geo.frame.scale,
        y: geo.frame.top + (storyPoint.y - geo.frame.scrollY) * geo.frame.scale,
      };
      const expected = expectedPin(point, geo.body, geo.frame.zoom);
      check(`${label}: the whole-story pin is where the story was pressed`, pinAt(pin, expected), { pin, expected });
    }
  }
}

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, ITEMS.length);
  await waitForFramesReady(page);

  // ---- Comment mode on and off -------------------------------------------------------------
  await preview.locator('[data-colab-collection-toolbar] h1').click();
  await page.keyboard.press('c');
  check('C turns comment mode on', await commentMode(page));
  await page.keyboard.press('Escape');
  check('Escape leaves comment mode', !(await commentMode(page)));
  await preview.locator('[data-colab-comment-mode-toggle]').click();
  check('the toolbar button turns comment mode on', await commentMode(page));
  check(
    'the toolbar button says it is on',
    (await preview.locator('[data-colab-comment-mode-toggle]').getAttribute('aria-checked')) === 'true',
  );

  // ---- Grid: frozen, scaled, at a phone viewport --------------------------------------------
  const button = await storyElement(page, 'item-0', BUTTON);
  check('grid draws the phone-sized story scaled down', button.frame.scale < 0.6, button.frame);
  await page.mouse.move(button.element.x, button.element.y);
  await page.waitForTimeout(150);
  const hover = await hoverBox(page);
  check(
    'the highlight is on the element under the pointer (inside the scaled iframe)',
    sameBox(hover, button.element) && hover.kind === 'element',
    { hover, element: button.element },
  );
  check('the highlight names the element', hover?.label === 'button “Button”', hover?.label);

  const t1 = await startThread(page, button.element, 'Grid: the primary button');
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
  check('its pin is on the button in the grid card', t1Pin.ok, t1Pin);

  // ---- A story scrolled inside its frame -----------------------------------------------------
  const scrollerTop = () =>
    page.evaluate(
      () =>
        document
          .querySelector('#storybook-preview-iframe')
          .contentDocument.querySelector('[data-colab-collection-scroller]').scrollTop,
    );
  const storyScroll = () => storyElement(page, 'item-1').then((geo) => geo.frame.scrollY);
  const tallBody = (await storyElement(page, 'item-1')).body;
  const pageBefore = await scrollerTop();
  await page.mouse.move(tallBody.left + 40, (tallBody.top + tallBody.bottom) / 2);
  for (let i = 0; i < 8; i += 1) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(300);
  const scrolled = await storyScroll();
  check('the wheel in comment mode scrolls the story inside its frame', scrolled > 300, scrolled);
  check('and not the page', (await scrollerTop()) === pageBefore, { before: pageBefore, after: await scrollerTop() });
  await scrollStory(page, 'item-1', 520);
  const item20 = await storyElement(page, 'item-1', ITEM_20);
  check(
    'the element is inside the visible part of the frame',
    item20.element.top > item20.body.top && item20.element.bottom < item20.body.bottom,
    item20,
  );
  await page.mouse.move(item20.element.x, item20.element.y);
  await page.waitForTimeout(150);
  check('the highlight is on the scrolled story’s element', sameBox(await hoverBox(page), item20.element));
  const t2 = await startThread(page, item20.element, 'Grid: item 20, scrolled');
  check(
    'the thread is on the button that was pressed',
    t2.thread.anchor.target?.name === 'Open item 20',
    t2.thread.anchor,
  );
  check('its pin is on it', (await elementPinCheck(page, t2.thread.id, 'item-1', ITEM_20)).ok);
  await scrollStory(page, 'item-1', 200);
  check(
    'the pin follows the story’s scroll',
    (await elementPinCheck(page, t2.thread.id, 'item-1', ITEM_20)).ok,
    await elementPinCheck(page, t2.thread.id, 'item-1', ITEM_20),
  );
  await scrollStory(page, 'item-1', 0);
  await waitForPinState(page, t2.thread.id, 'hidden').catch(() => undefined);
  const hiddenPin = (await pins(page, t2.thread.id))[0];
  check(
    'scrolled out of the frame, the pin is dimmed at the frame’s edge',
    hiddenPin?.state === 'hidden' && hiddenPin.bottom <= tallBody.bottom + 0.5,
    hiddenPin,
  );
  await scrollStory(page, 'item-1', 520);

  // ---- The whole story ------------------------------------------------------------------------
  const edge = await storyElement(page, 'item-2');
  const press = {
    x: (edge.body.left + edge.body.right) / 2,
    y: edge.body.top + (edge.body.bottom - edge.body.top) * 0.6,
  };
  await page.mouse.move(press.x, press.y);
  await page.waitForTimeout(150);
  check('the empty area highlights the whole story', (await hoverBox(page))?.kind === 'story');
  const t3 = await startThread(page, press, 'Grid: the whole story');
  const storyPoint = { x: t3.thread.anchor.x, y: t3.thread.anchor.y };
  check(
    'a press on the empty area starts a thread on the whole story, with where it was pressed',
    t3.thread.anchor.type === 'story' &&
      t3.thread.anchor.storyId === 'checks-comment-targets--right-edge' &&
      Math.abs(edge.frame.left + storyPoint.x * edge.frame.scale - press.x) <= 1.5 &&
      Math.abs(edge.frame.top + storyPoint.y * edge.frame.scale - press.y) <= 1.5,
    { anchor: t3.thread.anchor, press, frame: edge.frame },
  );

  // A header at a tablet viewport.
  const logout = await storyElement(page, 'item-4', LOG_OUT);
  const t4 = await startThread(page, logout.element, 'Grid: log out, tablet');
  check('the thread is on Log out', t4.thread.anchor.target?.name === 'Log out', t4.thread.anchor);

  const threads = [
    { id: t1.thread.id, item: 'item-0', find: BUTTON },
    { id: t2.thread.id, item: 'item-1', find: ITEM_20 },
    { id: t3.thread.id, item: 'item-2', storyPoint },
    { id: t4.thread.id, item: 'item-4', find: LOG_OUT },
  ];
  await allPinsInPlace('grid', threads);

  const counts = await page.evaluate(() =>
    Object.fromEntries(
      [
        ...document.querySelector('#storybook-preview-iframe').contentDocument.querySelectorAll('[data-colab-item]'),
      ].map((item) => [
        item.getAttribute('data-colab-item'),
        item.querySelector('[data-colab-thread-count]')?.getAttribute('data-colab-thread-count') ?? '0',
      ]),
    ),
  );
  check(
    'each frame header shows its open thread count',
    JSON.stringify(counts) ===
      JSON.stringify({ 'item-0': '1', 'item-1': '1', 'item-2': '1', 'item-3': '0', 'item-4': '1' }),
    counts,
  );

  // ---- Rows and Columns ------------------------------------------------------------------------
  await switchView(page, 'rows');
  await waitForFramesReady(page);
  check('comment mode stays on across views', await commentMode(page));
  await allPinsInPlace('rows', threads);
  await showItem(page, 'item-2');
  const edgeRows = await storyElement(page, 'item-2', RIGHT_EDGE);
  check(
    'rows: the custom-width story is drawn at 1 and centred',
    Math.abs(edgeRows.frame.scale - 1) < 0.01 && edgeRows.body.left > 400,
    edgeRows,
  );
  const t5 = await startThread(page, edgeRows.element, 'Rows: the right edge button at 700px');
  check('rows: the thread is on the right-edge button', t5.thread.anchor.target?.name === 'Right edge');
  threads.push({ id: t5.thread.id, item: 'item-2', find: RIGHT_EDGE });

  await switchView(page, 'columns');
  await waitForFramesReady(page);
  await allPinsInPlace('columns', threads);

  await page.setViewportSize({ width: 1200, height: 820 });
  await page.waitForTimeout(600);
  await switchView(page, 'grid');
  await waitForFramesReady(page);
  await scrollStory(page, 'item-1', 520);
  await allPinsInPlace('grid in a narrower window', threads);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(600);
  await switchView(page, 'columns');
  await waitForFramesReady(page);

  // ---- A live frame and look-alikes ----------------------------------------------------------
  await showItem(page, 'item-3');
  await preview.locator('[data-colab-item="item-3"] [data-story-frame-live-toggle]').click();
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
  const t6 = await startThread(page, rowC.element, 'Columns, live: delete row C');
  check(
    'the look-alike Delete is told apart by its row',
    t6.thread.anchor.target?.name === 'Delete' &&
      /^Row C\b/.test(t6.thread.anchor.target.context ?? '') &&
      t6.thread.anchor.target.lookAlikes === 4,
    t6.thread.anchor.target,
  );
  threads.push({ id: t6.thread.id, item: 'item-3', find: rowDelete('C') });
  await allPinsInPlace('columns, live', threads);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  if (await commentMode(page)) await preview.locator('[data-colab-comment-mode-toggle]').click();
  check('comment mode is off', !(await commentMode(page)));
  const action = async (name) => {
    const geo = await storyElement(page, 'item-3', { selector: `[data-action="${name}"]` });
    await page.mouse.click(geo.element.x, geo.element.y);
    await page.waitForTimeout(400);
  };
  await action('remove-b');
  check('outside comment mode the live story is used as usual', (await rowCount()) === 3);
  await page.keyboard.press('c');
  check('C in a live story that has focus turns comment mode on', await commentMode(page));
  await page.keyboard.press('Escape');
  check('…and Escape there leaves it', !(await commentMode(page)));
  await deleteOf('C');
  const rowCMoved = await elementPinCheck(page, t6.thread.id, 'item-3', MARKED);
  check('the pin follows Row C’s Delete when the row above is removed', rowCMoved.ok, rowCMoved);
  await action('only-d');
  await waitForPinState(page, t6.thread.id, 'detached').catch(() => undefined);
  const detached = (await pins(page, t6.thread.id))[0];
  const rowsBody = (await storyElement(page, 'item-3')).body;
  check(
    'filtered to Row D, the pin is detached (never on Row D’s Delete) and sits in the frame’s corner',
    detached?.state === 'detached' &&
      Math.abs(detached.left - rowsBody.left) <= 1.5 &&
      Math.abs(detached.top - rowsBody.top) <= 1.5,
    { detached, rowsBody },
  );
  check('a detached pin says so', /element is gone/.test(detached?.label ?? ''), detached?.label);
  await action('reset');
  await waitForPinState(page, t6.thread.id, 'attached').catch(() => undefined);
  await deleteOf('C');
  check('reset, the pin is back on Row C’s Delete', (await elementPinCheck(page, t6.thread.id, 'item-3', MARKED)).ok);

  // ---- Reading a thread from its pin -----------------------------------------------------------
  await showItem(page, 'item-0');
  const [p1] = await pins(page, t1.thread.id);
  await page.mouse.click(p1.left + 10, p1.top + 10);
  const card = preview.locator(`[data-colab-thread="${t1.thread.id}"]`);
  await card.waitFor({ timeout: 5000 });
  check('a pin opens its thread', (await card.textContent()).includes('Grid: the primary button'));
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
  // The pin opened the thread sidebar, which stays shown after the reload: the stories are
  // narrower, so the live story may be off screen (and unloaded) until it is scrolled to.
  await showItem(page, 'item-3');
  await deleteOf('C');
  await allPinsInPlace('after a reload (columns)', threads);

  // ---- Storybook's toolbar zoom ------------------------------------------------------------------
  // Zoom scales the preview iframe the page is in: the page lays out at 2× or ½× the size and is
  // drawn smaller or larger. Highlighting, picking and pins must hold, and every view must still lay
  // out and scroll inside the page (the page itself never scrolls).
  const setZoom = async (level) => {
    await page.click('button[aria-label="Change zoom level"]');
    await page.click(`[role="dialog"] button[aria-label="Zoom to ${level * 100}%"]`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    return page.evaluate(() => {
      const outer = document.querySelector('#storybook-preview-iframe');
      return outer.getBoundingClientRect().width / outer.offsetWidth;
    });
  };
  const layout = () =>
    page.evaluate(() => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const root = doc.scrollingElement;
      const scroller = doc.querySelector('[data-colab-collection-scroller]');
      const lefts = new Set(
        [...doc.querySelectorAll('[data-colab-item]')].map((item) => Math.round(item.getBoundingClientRect().left)),
      );
      const before = { top: scroller.scrollTop, left: scroller.scrollLeft };
      scroller.scrollTop = before.top + 200;
      scroller.scrollLeft = before.left + 200;
      const moved = { down: scroller.scrollTop > before.top, right: scroller.scrollLeft > before.left };
      scroller.scrollTop = before.top;
      scroller.scrollLeft = before.left;
      return {
        pageScrolls: root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1,
        scrollerFits: scroller.getBoundingClientRect().bottom <= root.clientHeight + 1,
        columns: lefts.size,
        moved,
      };
    });
  const modeOn = async () => {
    if (!(await commentMode(page))) await preview.locator('[data-colab-comment-mode-toggle]').click();
  };
  await switchView(page, 'grid');
  await waitForFramesReady(page);
  const gridColumns = { 1: (await layout()).columns };
  await modeOn();
  const zoomPicks = {
    0.5: { item: 'item-1', find: { selector: 'button', text: 'Open item 12' }, view: 'grid' },
    2: { item: 'item-2', find: { selector: 'span', text: 'Left' }, view: 'columns' },
  };
  for (const level of [0.5, 2]) {
    const percent = `${level * 100}%`;
    const zoom = await setZoom(level);
    check(`Storybook's zoom buttons work on the collection page (${percent})`, Math.abs(zoom - level) < 0.01, zoom);
    for (const view of ['grid', 'rows', 'columns']) {
      await switchView(page, view);
      await waitForFramesReady(page);
      if (view === 'grid') await scrollStory(page, 'item-1', 520);
      const shape = await layout();
      if (view === 'grid') gridColumns[level] = shape.columns;
      check(
        `${percent} ${view}: the page fits the zoomed preview and its stories scroll inside it`,
        !shape.pageScrolls &&
          shape.scrollerFits &&
          (view === 'columns' ? shape.moved.right : shape.moved.down || view === 'grid'),
        shape,
      );
      const pick = zoomPicks[level];
      if (pick.view === view) {
        await showItem(page, pick.item);
        const geo = await storyElement(page, pick.item, pick.find);
        await page.mouse.move(geo.element.x, geo.element.y);
        await page.waitForTimeout(150);
        check(
          `${percent} ${view}: the highlight is on the element under the pointer`,
          sameBox(await hoverBox(page), geo.element),
          {
            hover: await hoverBox(page),
            element: geo.element,
          },
        );
        const started = await startThread(page, geo.element, `Zoom ${percent}: ${pick.find.text}`);
        check(
          `${percent} ${view}: a press picks that element`,
          started.thread.anchor.type === 'element' && started.thread.anchor.target.text === pick.find.text,
          started.thread.anchor,
        );
        threads.push({ id: started.thread.id, item: pick.item, find: pick.find });
      }
      await allPinsInPlace(`${percent} ${view}`, threads);
    }
  }
  check(
    'grid fits more columns when zoomed out and fewer when zoomed in',
    gridColumns[0.5] > gridColumns[1] && gridColumns[2] < gridColumns[1],
    gridColumns,
  );
  check('zoom goes back to 100%', Math.abs((await setZoom(1)) - 1) < 0.01);

  // ---- Screenshots (light: hover and an open thread) -------------------------------------------
  await switchView(page, 'grid');
  await waitForFramesReady(page);
  await scrollStory(page, 'item-1', 520);
  await modeOn();
  const logo = await storyElement(page, 'item-4', { selector: 'svg' });
  await page.mouse.move(logo.element.x, logo.element.y);
  await page.waitForTimeout(200);
  check(
    'the logo is highlighted as an image',
    /^(img|svg)/.test((await hoverBox(page))?.label ?? ''),
    await hoverBox(page),
  );
  await page.screenshot({ path: join(OUT, 'comments-light.png') });
  const [p4] = await pins(page, t4.thread.id);
  await page.mouse.click(p4.left + 10, p4.top + 10);
  await preview.locator(`[data-colab-thread="${t4.thread.id}"]`).waitFor();
  await page.screenshot({ path: join(OUT, 'comments-thread-light.png') });

  check('no page errors', errors.length === 0, errors.list?.() ?? errors);
} finally {
  await browser.close();
}

// ---- Dark: the composer open on an element --------------------------------------------------------
{
  const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900, colorScheme: 'dark' });
  const preview = page.frameLocator('#storybook-preview-iframe');
  try {
    await page.goto(COLLECTION_URL);
    await waitForCollection(page, ITEMS.length);
    await waitForFramesReady(page);
    await preview.locator('[data-colab-comment-mode-toggle]').click();
    const logo = await storyElement(page, 'item-4', { selector: 'svg' });
    await page.mouse.click(logo.element.x, logo.element.y);
    await preview.locator('[data-colab-composer="thread"]').fill('Should the logo link home?');
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, 'comments-dark.png') });
    check('dark: no page errors', errors.length === 0, errors.list?.() ?? errors);
  } finally {
    await browser.close();
  }
  console.log(`  screenshots in ${OUT}`);
}
done();
