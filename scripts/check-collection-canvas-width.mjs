// A story's TEMPORARY width (set with its width handle; this page only, while it stays loaded; never
// saved), the parts that need a real page or the MCP endpoint:
// - arranging keeps it; it is never in sessionStorage; a reload of the tab clears it (a 0.2.0
//   sessionStorage entry is ignored and deleted), and another tab does not have it;
// - an agent's saved viewport clears it, as the menus do: set_story_viewport clears that story's,
//   update_collection { viewport } clears every story's, and the page itself sends no write.
// The handle itself (drag, snap, Alt, Escape, keys), its marker and the resets are in the "Canvas, placed"
// story, and which viewport a story gets in "Viewport precedence" (CollectionRouteView.stories.tsx).
// Run with `pnpm check:browser collection-canvas-width`.
import { readFileSync, writeFileSync } from 'node:fs';

import {
  SB,
  arrange,
  check,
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

/** The width a story's iframe is drawn at (CSS px, before the canvas's zoom), or null while it loads. */
const widthOf = (page, itemId) =>
  inPage(
    page,
    (doc, itemId) =>
      doc.querySelector(`[data-colab-item="${itemId}"] iframe[data-story-frame-iframe]`)?.offsetWidth ?? null,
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

const slider = (itemId) => preview.locator(`[data-colab-item="${itemId}"] [data-colab-width-handle]`);
const stored = () =>
  inPage(page, (doc) => doc.defaultView.sessionStorage.getItem('addon-colab/canvas-widths/collection'));

// --- Arranging, reload, other tab --------------------------------------------------------------------------
await slider('item-b').focus();
await page.keyboard.press('PageDown');
await settle(page);
check('Page Down on the handle sets a temporary width', (await marker(page, 'item-b')) === '414');
await arrange(preview, 'rows');
await waitReady(page, 'item-b');
await settle(page, 500);
check(
  'after arranging the temporary width is kept',
  (await widthOf(page, 'item-b')) === 414 && (await marker(page, 'item-b')) === '414',
);
check('a temporary width is never stored in the tab', (await stored()) === null);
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
  (await widthOf(page, 'item-b')) === 480 && (await marker(page, 'item-b')) === null,
  await widthOf(page, 'item-b'),
);
check('… and deletes the stored one', (await stored()) === null);
check('the reload wrote nothing', fileText() === beforeReload);
await slider('item-b').focus();
await page.keyboard.press('PageDown');
await settle(page);
check('a temporary width can be set again after the reload', (await marker(page, 'item-b')) === '414');
const otherTab = await page.context().newPage();
await otherTab.goto(COLLECTION_URL);
await waitForCollection(otherTab, 2);
await waitReady(otherTab, 'item-b');
await settle(otherTab, 800);
check(
  'another tab does not have it',
  (await widthOf(otherTab, 'item-b')) === 480 && (await marker(otherTab, 'item-b')) === null,
);
await otherTab.close();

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
// Now: item-h has its own mobile2 (414), item-b none (480).
await spyRequests(page);
await slider('item-h').focus();
await page.keyboard.press('PageUp');
await settle(page);
check(
  'two stories at temporary widths',
  (await marker(page, 'item-b')) === '414' && (await marker(page, 'item-h')) === '834',
);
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
await settle(page);
check(
  "an agent's set_story_viewport clears that story's temporary width and the story shows the choice",
  (await marker(page, 'item-b')) === null && (await widthOf(page, 'item-b')) === 320,
  { marker: await marker(page, 'item-b'), width: await widthOf(page, 'item-b') },
);
check("… and leaves the other story's", (await marker(page, 'item-h')) === '834');
await slider('item-b').focus();
await page.keyboard.press('PageUp');
await settle(page);
check('item-b at a temporary width again', (await marker(page, 'item-b')) !== null);
await mcp('update_collection', { collectionId: 'collection', viewport: 'tablet' });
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
await settle(page);
check(
  "an agent's update_collection { viewport } clears every story's temporary width",
  (await marker(page, 'item-b')) === null && (await marker(page, 'item-h')) === null,
);
check(
  '… and the stories show their own saved viewports',
  (await widthOf(page, 'item-b')) === 320 && (await widthOf(page, 'item-h')) === 414,
);
check('… and nothing temporary was kept for the tab', (await stored()) === null);
const agentWrites = await writesSent(page);
check('the page sent no write while the agent changed viewports', agentWrites.length === 0, agentWrites);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
