// Stories on the Canvas view are the same as in the other views, and the width handle sets a
// TEMPORARY width (this page only, while it stays loaded; never saved):
// - the same story at the same viewport has the same frame URL, the same iframe size and the same
//   rendered layout in Rows and in Canvas (at 100% zoom);
// - dragging a story's width handle at 50% zoom changes its width by twice the drag, live (the story
//   re-lays out; its iframe is not reloaded), shows the width beside the handle, does not move the
//   story or pan; on release the story keeps the width, its title bar marks it, and NOTHING is
//   written: the collection file is byte-identical and the page sends no write over the channel;
// - near a viewport's width it snaps (8 screen px at any zoom) and names the viewport; Alt turns
//   snapping off; Escape cancels a drag; still nothing written;
// - the handle is a focusable slider: arrow keys step 10px (50 with Shift), Page Up/Down jump to the
//   next viewport; nothing written;
// - the temporary width is Canvas-only (Rows shows the saved size), is kept across view switches, is
//   never in sessionStorage, is cleared by a reload of the tab (a 0.2.0 sessionStorage entry is ignored
//   and deleted), and another tab does not have it;
// - the marker's reset button and the toolbar's "Reset temporary widths" put stories back; choosing a
//   viewport in a story's menu saves it and clears that story's temporary width; choosing one in the
//   toolbar menu clears every story's;
// - an agent's saved viewport takes effect the same way: set_story_viewport clears that story's
//   temporary width, update_collection { viewport } clears every story's, and the page still sends
//   nothing;
// - the marker names the viewport the width snapped to on a story wide enough (Tablet at 834), not
//   on a narrow one; at 320 px the title is cut with an ellipsis and nothing in the title bar overflows.
// Run with `pnpm check:browser collection-canvas-width`.
import { readFileSync, writeFileSync } from 'node:fs';

import {
  SB,
  boxInPage,
  check,
  chooseView,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  waitForCollection,
} from './collection-lib.mjs';

/** Writes the test collection with `items`. */
async function writeCanvas(items, view) {
  writeFileSync(
    COLLECTION_FILE,
    JSON.stringify(
      {
        schemaVersion: 3,
        id: 'collection',
        name: 'Collection',
        view,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        items,
        threads: [],
      },
      null,
      2,
    ) + '\n',
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
}

const inPage = (page, fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return new Function('doc', 'arg', `return (${source})(doc, arg)`)(doc, value);
    },
    [fn.toString(), arg],
  );

/** A story frame's URL, iframe size and the boxes of the story's elements (relative to its body). */
const frameFacts = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) => {
      const item = doc.querySelector(`[data-colab-item="${itemId}"]`);
      const iframe = item?.querySelector('iframe[data-story-frame-iframe]');
      const story = iframe?.contentDocument;
      if (!story?.querySelector('#storybook-root > *')) return null;
      const origin = story.body.getBoundingClientRect();
      const layout = [...story.querySelectorAll('#storybook-root *')].slice(0, 40).map((el) => {
        const r = el.getBoundingClientRect();
        return [
          el.tagName,
          Math.round(r.left - origin.left),
          Math.round(r.top - origin.top),
          Math.round(r.width),
          Math.round(r.height),
        ].join(':');
      });
      const rect = item.getBoundingClientRect();
      return {
        src: iframe.getAttribute('src'),
        width: iframe.offsetWidth,
        height: iframe.offsetHeight,
        innerWidth: iframe.contentWindow.innerWidth,
        layout,
        position: item.getAttribute('data-colab-position'),
        left: rect.left,
        top: rect.top,
        mark: iframe.contentWindow.__mark ?? null,
        handle: item.querySelector('[data-colab-width-handle]') && {
          now: Number(item.querySelector('[data-colab-width-handle]').getAttribute('aria-valuenow')),
          text: item.querySelector('[data-colab-width-handle]').getAttribute('aria-valuetext'),
        },
        label: item.querySelector('[data-colab-width-label]')?.textContent ?? null,
        menu:
          item.querySelector('[data-colab-viewport-menu="item"]')?.getAttribute('data-colab-viewport-label') ?? null,
      };
    },
    itemId,
  );

const markFrame = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) => {
      doc.querySelector(`[data-colab-item="${itemId}"] iframe`).contentWindow.__mark = 'kept';
    },
    itemId,
  );

const waitReady = (page, itemId) =>
  page.waitForFunction(
    (itemId) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const frame = doc.querySelector(`[data-colab-item="${itemId}"] [data-story-frame]`);
      const story = frame?.querySelector('iframe')?.contentDocument;
      return (
        frame?.getAttribute('data-story-frame-status') === 'ready' && !!story?.querySelector('#storybook-root > *')
      );
    },
    itemId,
    { timeout: 30000 },
  );

/** The width handle's box, once focusing it has panned it into view. */
async function handleBox(page) {
  await page
    .frameLocator('#storybook-preview-iframe')
    .locator('[data-colab-item="item-b"] [data-colab-width-handle]')
    .focus();
  await page.waitForTimeout(200);
  return boxInPage(page, '[data-colab-item="item-b"] [data-colab-width-handle]');
}

const itemOf = (id) => readCollection().items.find((item) => item.id === id);
const settle = (page, ms = 300) => page.waitForTimeout(ms);
const fileText = () => readFileSync(COLLECTION_FILE, 'utf8');

/**
 * Records the operation of every collection request the preview sends over the channel
 * (`window.__colabOps`). Installed once per preview window; call again after a reload.
 */
const spyRequests = (page) =>
  page.evaluate(() => {
    const preview = document.querySelector('#storybook-preview-iframe').contentWindow;
    if (preview.__colabOps) return;
    preview.__colabOps = [];
    const channel = preview.__STORYBOOK_ADDONS_CHANNEL__;
    const emit = channel.emit.bind(channel);
    channel.emit = (event, ...args) => {
      if (event === 'addon-colab/collection-request') {
        try {
          preview.__colabOps.push(JSON.parse(args[0].payload).op);
        } catch {
          preview.__colabOps.push('?');
        }
      }
      return emit(event, ...args);
    };
  });
/** Requests that change the collection, sent since the spy was installed (reads and reports are not). */
const writesSent = (page) =>
  page.evaluate(() =>
    document
      .querySelector('#storybook-preview-iframe')
      .contentWindow.__colabOps.filter((op) => !['list', 'get'].includes(op) && !op.startsWith('report')),
  );
/** The story's temporary-width marker in its title bar: its width, or null. */
const marker = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) =>
      doc
        .querySelector(`[data-colab-item="${itemId}"] [data-colab-temporary-width]`)
        ?.getAttribute('data-colab-temporary-width') ?? null,
    itemId,
  );
/** Checks that nothing was written: the same file text, and no write request on the channel. */
async function nothingWritten(page, name, since) {
  const writes = await writesSent(page);
  check(`${name}: the collection file is unchanged`, fileText() === since);
  check(`${name}: no write over the channel`, writes.length === 0, writes);
}

// Header (responsive) at Large mobile (414) on its own; Button with no viewport.
await writeCanvas(
  [
    { id: 'item-h', storyId: 'example-header--logged-in', viewport: { name: 'mobile2' }, position: { x: 0, y: 0 } },
    { id: 'item-b', storyId: 'example-button--primary', position: { x: 600, y: 0 } },
  ],
  'rows',
);
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 2);
await waitReady(page, 'item-h');
await settle(page, 800);
const preview = page.frameLocator('#storybook-preview-iframe');
const inRows = await frameFacts(page, 'item-h');

// --- Same story, same frame in Rows and in Canvas ------------------------------------------------------
await chooseView(preview, 'canvas');
await page.waitForFunction(() =>
  document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-canvas]'),
);
await preview.locator('[data-colab-zoom="reset"]').click();
await waitReady(page, 'item-h');
await settle(page, 800);
const inCanvas = await frameFacts(page, 'item-h');
check('Rows and Canvas load the same frame URL', inRows.src === inCanvas.src, {
  rows: inRows.src,
  canvas: inCanvas.src,
});
check(
  'Rows and Canvas give the iframe the same size',
  inRows.width === inCanvas.width && inRows.height === inCanvas.height && inCanvas.width === 414,
  { rows: [inRows.width, inRows.height], canvas: [inCanvas.width, inCanvas.height] },
);
check(
  'Rows and Canvas render the same layout at 100%',
  JSON.stringify(inRows.layout) === JSON.stringify(inCanvas.layout),
  {
    rows: inRows.layout.slice(0, 6),
    canvas: inCanvas.layout.slice(0, 6),
  },
);
const button = await frameFacts(page, 'item-b');
check('a story with no viewport is 480 wide on the canvas, as in Columns', button.width === 480, button.width);

// From here on, nothing the width handle does may write.
await spyRequests(page);
await settle(page, 500);
let saved = fileText();

// --- Drag the width at 50% ------------------------------------------------------------------------------
for (let i = 0; i < 3; i += 1) {
  await preview.locator('[data-colab-zoom="out"]').click();
  await settle(page, 150);
}
await waitReady(page, 'item-b');
await markFrame(page, 'item-b');
const startB = await frameFacts(page, 'item-b');
const transformBefore = await inPage(
  page,
  (doc) => doc.querySelector('[data-colab-canvas]').firstElementChild.style.transform,
);
let handle = await handleBox(page);
const grab = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
await page.mouse.move(grab.x, grab.y);
await page.mouse.down();
await page.mouse.move(grab.x + 25, grab.y, { steps: 4 });
await page.mouse.move(grab.x + 50, grab.y + 30, { steps: 4 });
await settle(page);
let mid = await frameFacts(page, 'item-b');
check(
  'mid-drag at 50%: 50 screen px make the story 100 px wider',
  mid.width === 580 && mid.innerWidth === 580,
  mid.width,
);
check('mid-drag the width is shown beside the handle', mid.label === '580 px', mid.label);
check('mid-drag the story re-lays out without reloading', mid.mark === 'kept');
check('mid-drag the slider says the width', mid.handle.now === 580 && mid.handle.text === '580 pixels', mid.handle);
await page.mouse.up();
await settle(page, 800);
let after = await frameFacts(page, 'item-b');
check('after release the story keeps the width', after.width === 580 && after.mark === 'kept', after.width);
check('after release the title bar marks the temporary width', (await marker(page, 'item-b')) === '580');
await nothingWritten(page, 'drag and release', saved);
check(
  'the drag did not move the story',
  after.position === startB.position && Math.abs(after.left - startB.left) < 1 && Math.abs(after.top - startB.top) < 1,
  { before: startB, after },
);
check(
  'the drag did not pan the canvas',
  (await inPage(page, (doc) => doc.querySelector('[data-colab-canvas]').firstElementChild.style.transform)) ===
    transformBefore,
);
check('the frame header viewport menu still shows no saved viewport', after.menu === null, after.menu);

// --- Snap to a viewport --------------------------------------------------------------------------------
await preview.locator('[data-colab-zoom="reset"]').click();
await settle(page);
await waitReady(page, 'item-b');
handle = await handleBox(page);
let at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
// 580 → 417 is 3 px from Large mobile (414): snaps.
await page.mouse.move(at.x, at.y);
await page.mouse.down();
await page.mouse.move(at.x - 80, at.y, { steps: 4 });
await page.mouse.move(at.x - 163, at.y, { steps: 4 });
await settle(page);
mid = await frameFacts(page, 'item-b');
check('within 8 screen px of a viewport the width snaps to it', mid.width === 414, mid.width);
check('the label names the viewport while snapped', mid.label === '414 pxLarge mobile', mid.label);
await page.mouse.up();
await settle(page, 1000);
check(
  "released while snapped, the story is at that viewport's width",
  (await frameFacts(page, 'item-b')).width === 414,
);
check('the marker shows the snapped width', (await marker(page, 'item-b')) === '414');
check(
  'the marker names the viewport for screen readers',
  /Large mobile/.test(
    await preview
      .locator('[data-colab-item="item-b"] [data-colab-temporary-width] [role="img"]')
      .getAttribute('aria-label'),
  ),
);
await nothingWritten(page, 'a snapped drag', saved);
check('the story has no saved viewport', !('viewport' in itemOf('item-b')), itemOf('item-b'));

// Alt: no snapping.
await waitReady(page, 'item-b');
handle = await handleBox(page);
at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
await page.mouse.move(at.x, at.y);
await page.mouse.down();
await page.keyboard.down('Alt');
await page.mouse.move(at.x + 1, at.y, { steps: 1 });
await page.mouse.move(at.x + 3, at.y, { steps: 2 });
await settle(page);
mid = await frameFacts(page, 'item-b');
check('with Alt held the width does not snap', mid.width === 417 && mid.label === '417 px', mid);
await page.mouse.up();
await page.keyboard.up('Alt');
await settle(page, 800);
check('released with Alt, the story keeps the free width', (await marker(page, 'item-b')) === '417');
await nothingWritten(page, 'an Alt drag', saved);

// At 200% the snap distance is still 8 screen px: 3 px of width (6 screen px) snaps, 5 px (10) does not.
for (let i = 0; i < 4; i += 1) {
  await preview.locator('[data-colab-zoom="in"]').click();
  await settle(page, 100);
}
let zoom = Number(await preview.locator('[data-colab-zoom-level]').getAttribute('data-colab-zoom-level'));
check('at 200% zoom', zoom === 2, zoom);
handle = await handleBox(page);
at = { x: handle.x + handle.width / 2, y: handle.y + Math.min(handle.height / 2, 40) };
await page.mouse.move(at.x, at.y);
await page.mouse.down();
await page.mouse.move(at.x + 4, at.y, { steps: 2 }); // 417 + 2 = 419: 5 px from 414 = 10 screen px
await settle(page);
const far = await frameFacts(page, 'item-b');
await page.mouse.move(at.x - 10, at.y, { steps: 2 }); // 417 - 5 = 412: 2 px = 4 screen px
await settle(page);
const close = await frameFacts(page, 'item-b');
await page.keyboard.press('Escape');
await page.mouse.up();
await settle(page, 600);
check('at 200%, 10 screen px away does not snap', far.width === 419, far.width);
check('at 200%, 4 screen px away snaps', close.width === 414, close.width);
const cancelled = await frameFacts(page, 'item-b');
check(
  'Escape cancels a drag: back at the width before it',
  cancelled.width === 417 && (await marker(page, 'item-b')) === '417',
  cancelled.width,
);
await nothingWritten(page, 'a cancelled drag', saved);

// --- Keyboard -----------------------------------------------------------------------------------------------
await preview.locator('[data-colab-zoom="reset"]').click();
await settle(page);
const slider = preview.locator('[data-colab-item="item-b"] [data-colab-width-handle]');
await slider.focus();
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await settle(page, 100);
let facts = await frameFacts(page, 'item-b');
check(
  'arrow keys step the width by 10 px, shown at once',
  facts.handle.now === 437 && facts.width === 437 && (await marker(page, 'item-b')) === '437',
  facts.handle,
);
await page.keyboard.press('Shift+ArrowLeft');
await settle(page, 100);
check('Shift+arrow steps 50 px', (await frameFacts(page, 'item-b')).width === 387);
await page.keyboard.press('PageUp');
await settle(page, 100);
facts = await frameFacts(page, 'item-b');
check(
  'Page Up jumps to the next larger viewport, named',
  facts.handle.text === '414 pixels, Large mobile' && facts.width === 414,
  facts.handle,
);
await page.keyboard.press('PageUp');
await settle(page, 100);
check('… and the next', (await frameFacts(page, 'item-b')).width === 834);
await page.keyboard.press('PageDown');
await settle(page, 1000);
check('Page Down jumps to the next smaller viewport', (await frameFacts(page, 'item-b')).width === 414);
check('the handle keeps focus', await slider.evaluate((el) => el === el.ownerDocument.activeElement));
await nothingWritten(page, 'width keys', saved);

// --- Other views, reload, other tab ----------------------------------------------------------------------
// The temporary width is Canvas-only: Rows shows the saved (default) size.
await chooseView(preview, 'rows');
await waitReady(page, 'item-b');
await settle(page, 500);
const rowsWidth = (await frameFacts(page, 'item-b')).width;
check('Rows shows the story at its saved size, not the temporary width', rowsWidth > 600, rowsWidth);
check('Rows shows no marker', (await marker(page, 'item-b')) === null);
await chooseView(preview, 'canvas');
await page.waitForFunction(() =>
  document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-canvas]'),
);
await waitReady(page, 'item-b');
await settle(page, 500);
check(
  'back on the Canvas the temporary width is kept',
  (await frameFacts(page, 'item-b')).width === 414 && (await marker(page, 'item-b')) === '414',
);
check(
  'a temporary width is never stored in the tab',
  (await inPage(page, (doc) => doc.defaultView.sessionStorage.getItem('addon-colab/canvas-widths/collection'))) ===
    null,
);
// A width an earlier version left in sessionStorage is ignored and deleted on the next load.
await inPage(page, (doc) =>
  doc.defaultView.sessionStorage.setItem('addon-colab/canvas-widths/collection', '{"item-b":600}'),
);
const beforeReload = fileText();
await page.reload();
await waitForCollection(page, 2);
await waitReady(page, 'item-b');
await settle(page, 800);
check(
  'a reload of the tab clears it (and ignores a stored one)',
  (await frameFacts(page, 'item-b')).width === 480 && (await marker(page, 'item-b')) === null,
  await frameFacts(page, 'item-b'),
);
check(
  '… and deletes the stored one',
  (await inPage(page, (doc) => doc.defaultView.sessionStorage.getItem('addon-colab/canvas-widths/collection'))) ===
    null,
);
check('the reload wrote nothing', fileText() === beforeReload);
const otherTab = await page.context().newPage();
await otherTab.goto(COLLECTION_URL);
await waitForCollection(otherTab, 2);
await waitReady(otherTab, 'item-b');
await settle(otherTab, 800);
check(
  'another tab does not have it',
  (await frameFacts(otherTab, 'item-b')).width === 480 && (await marker(otherTab, 'item-b')) === null,
);
await otherTab.close();
await spyRequests(page);
saved = fileText();
// A temporary width again, for the reset below.
await slider.focus();
await page.keyboard.press('PageDown');
await settle(page, 500);
check('a temporary width can be set again after the reload', (await marker(page, 'item-b')) === '414');

// --- Reset ------------------------------------------------------------------------------------------------
await preview.locator('[data-colab-item="item-b"] [data-colab-temporary-width-reset]').click();
await settle(page, 300);
check(
  "the marker's reset button puts the story back at its saved width",
  (await frameFacts(page, 'item-b')).width === 480 && (await marker(page, 'item-b')) === null,
);
// Two stories at temporary widths, reset from the toolbar's viewport menu.
await slider.focus();
await page.keyboard.press('ArrowRight');
await preview.locator('[data-colab-item="item-h"] [data-colab-width-handle]').focus();
await page.keyboard.press('PageUp');
await settle(page, 300);
check(
  'two stories at temporary widths',
  (await marker(page, 'item-b')) === '490' && (await marker(page, 'item-h')) === '834',
);
await preview.locator('[data-colab-viewport-menu="collection"]').click();
const temporaryLine = await preview.locator('[data-colab-viewport-temporary]').textContent();
check('the toolbar menu says how many', temporaryLine.startsWith('2 stories have a temporary width'), temporaryLine);
await preview.locator('[data-colab-viewport-reset-temporary]').click();
await settle(page, 300);
check(
  '"Reset temporary widths" resets every story',
  (await marker(page, 'item-b')) === null &&
    (await marker(page, 'item-h')) === null &&
    (await frameFacts(page, 'item-h')).width === 414,
);
await nothingWritten(page, 'resetting', saved);

// --- A menu choice saves, and clears the temporary width ----------------------------------------------------
await slider.focus();
await page.keyboard.press('ArrowRight');
await settle(page, 300);
await preview.locator('[data-colab-item="item-b"] [data-colab-viewport-menu="item"]').click();
await preview.locator('[data-colab-viewport-option="mobile1"]').click();
await settle(page, 1000);
check(
  "a story's viewport menu saves its choice",
  JSON.stringify(itemOf('item-b').viewport) === '{"name":"mobile1"}',
  itemOf('item-b'),
);
await waitReady(page, 'item-b');
check(
  "… and clears that story's temporary width",
  (await marker(page, 'item-b')) === null && (await frameFacts(page, 'item-b')).width === 320,
);
await slider.focus();
await page.keyboard.press('PageUp');
await preview.locator('[data-colab-item="item-h"] [data-colab-width-handle]').focus();
await page.keyboard.press('PageUp');
await settle(page, 300);
await preview.locator('[data-colab-viewport-menu="collection"]').click();
await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-option="tablet"]').click();
await settle(page, 1000);
check('the toolbar menu saves its choice', JSON.stringify(readCollection().viewport) === '{"name":"tablet"}');
check(
  "… and clears every story's temporary width",
  (await marker(page, 'item-b')) === null && (await marker(page, 'item-h')) === null,
);
await waitReady(page, 'item-b');
check(
  '… and clears every per-story viewport, so both stories show the toolbar choice',
  readCollection().items.every((item) => !item.viewport) &&
    (await frameFacts(page, 'item-b')).width === 834 &&
    (await frameFacts(page, 'item-h')).width === 834,
  readCollection().items,
);
await handleBox(page);

// Per-story viewports chosen afterwards still win over the toolbar's.
for (const [itemId, key] of [
  ['item-b', 'mobile1'],
  ['item-h', 'mobile2'],
]) {
  // From the keyboard: at 834 the stories overlap, and item-b's frame covers item-h's menu button.
  await preview.locator(`[data-colab-item="${itemId}"] [data-colab-viewport-menu="item"]`).focus();
  await page.keyboard.press('Enter');
  await preview.locator(`[data-colab-viewport-panel] [data-colab-viewport-option="${key}"]`).click();
  await settle(page, 1000);
}
await waitReady(page, 'item-b');
check(
  'stories chosen their own viewport afterwards show it',
  (await frameFacts(page, 'item-b')).width === 320 && (await frameFacts(page, 'item-h')).width === 414,
);

// --- Use collection viewport removes it ------------------------------------------------------------------------
await preview.locator('[data-colab-item="item-b"] [data-colab-viewport-menu="item"]').click();
await preview.locator('[data-colab-viewport-option="default"]').click();
await settle(page, 1000);
check(
  '"Use collection viewport" in the story\'s menu removes the per-story width',
  !('viewport' in itemOf('item-b')),
  itemOf('item-b'),
);
await waitReady(page, 'item-b');
check(
  'and the story is back at the collection-wide viewport',
  (await frameFacts(page, 'item-b')).width === 834,
  (await frameFacts(page, 'item-b')).width,
);

// --- An agent's viewport choice clears temporary widths, like the menus -------------------------------------
/** Calls a tool on the addon's MCP endpoint, as a coding agent would. */
async function mcp(name, args) {
  const response = await fetch(`${SB}/colab/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await response.json();
  if (body.error || body.result.isError) throw new Error(`${name}: ${JSON.stringify(body.error ?? body.result)}`);
}
// Now: collection tablet (834); item-h its own mobile2 (414); item-b none (834).
await slider.focus();
await page.keyboard.press('ArrowRight');
await preview.locator('[data-colab-item="item-h"] [data-colab-width-handle]').focus();
await page.keyboard.press('PageUp');
await settle(page, 300);
check(
  'two stories at temporary widths again',
  (await marker(page, 'item-b')) === '844' && (await marker(page, 'item-h')) === '834',
);
await page.evaluate(() => (document.querySelector('#storybook-preview-iframe').contentWindow.__colabOps.length = 0));
await mcp('set_story_viewport', { collectionId: 'collection', itemId: 'item-b', viewport: 'mobile1' });
await page
  .waitForFunction(
    () =>
      !document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-item="item-b"] [data-colab-temporary-width]'),
    null,
    { timeout: 5000 },
  )
  .catch(() => {});
await waitReady(page, 'item-b');
await settle(page, 300);
check(
  "an agent's set_story_viewport clears that story's temporary width and the story shows the choice",
  (await marker(page, 'item-b')) === null && (await frameFacts(page, 'item-b')).width === 320,
  { marker: await marker(page, 'item-b'), width: (await frameFacts(page, 'item-b')).width },
);
check("… and leaves the other story's", (await marker(page, 'item-h')) === '834');
await slider.focus();
await page.keyboard.press('PageUp');
await settle(page, 300);
check('item-b at a temporary width again', (await marker(page, 'item-b')) !== null);
await mcp('update_collection', { collectionId: 'collection', viewport: null });
await page
  .waitForFunction(
    () =>
      !document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-temporary-width]'),
    null,
    { timeout: 5000 },
  )
  .catch(() => {});
await settle(page, 300);
check(
  "an agent's update_collection { viewport } clears every story's temporary width",
  (await marker(page, 'item-b')) === null && (await marker(page, 'item-h')) === null,
);
check(
  '… and the stories show their saved viewports',
  (await frameFacts(page, 'item-b')).width === 320 && (await frameFacts(page, 'item-h')).width === 414,
);
check(
  '… and nothing temporary was kept for the tab',
  (await inPage(page, (doc) => doc.defaultView.sessionStorage.getItem('addon-colab/canvas-widths/collection'))) ===
    null,
);
const agentWrites = await writesSent(page);
check('the page sent no write while the agent changed viewports', agentWrites.length === 0, agentWrites);

// --- The marker names a snapped viewport where there is room ------------------------------------------------
// Now: item-b saved mobile1 (320), item-h saved mobile2 (414), no collection viewport.
/** The story's title bar: marker text, title cut or not, and how far anything sticks out on the right. */
const titleBar = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) => {
      const header = doc.querySelector(`[data-colab-item="${itemId}"] [data-story-frame] > header`);
      const title = header.querySelector('a');
      const box = header.getBoundingClientRect();
      return {
        width: Math.round(box.width),
        marker: header.querySelector('[data-colab-temporary-width]')?.textContent.replace(/\u00a0/g, ' ') ?? null,
        name: header.querySelector('[data-colab-temporary-width-name]')?.textContent ?? null,
        title: Math.round(title.getBoundingClientRect().width),
        cut: title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
        overflow: Math.round(
          Math.max(...[...header.querySelectorAll('*')].map((el) => el.getBoundingClientRect().right)) - box.right,
        ),
      };
    },
    itemId,
  );
await slider.focus();
await page.keyboard.press('PageUp');
await page.keyboard.press('PageUp');
await preview.locator('[data-colab-item="item-h"] [data-colab-width-handle]').focus();
await page.keyboard.press('PageDown');
await settle(page, 900);
const wide = await titleBar(page, 'item-b');
check('a wide story snapped to a viewport names it in its marker', wide.marker === '834 px · Tablet', wide);
const narrow = await titleBar(page, 'item-h');
check('a narrow story (320 px) shows only the width', narrow.marker === '320 px' && narrow.name === null, narrow);
check(
  '… its title is cut cleanly with an ellipsis, keeps room, and nothing in the title bar overflows',
  narrow.width <= 324 && narrow.cut && narrow.title >= 80 && narrow.overflow <= 0,
  narrow,
);
check('no page errors', errors.length === 0, errors);
await browser.close();
done();
