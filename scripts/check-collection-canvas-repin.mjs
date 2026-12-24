// A detached comment on the canvas (issue #7):
// - the pin is detached, the sidebar's row says its element is not found, and the agent tools say `missing`;
// - the expanded thread offers Re-pin; Escape stops re-pinning and keeps the thread open;
// - an element of another story is refused with a notice, and re-pinning goes on;
// - picking the element replaces the thread's target in the file, keeping its item, text and replies; its
//   pin attaches, the row's note and Re-pin go, and the agent tools say `matched`.
// Writes screenshots to $OUT. Run with `pnpm check:browser canvas-repin`.
import {
  COLLECTION_ID,
  COLLECTION_URL,
  check,
  done,
  launch,
  readCollection,
  savedPaused,
  SB,
  waitForCollection,
} from './collection-lib.mjs';
import {
  commentMode,
  showItem,
  storyElement,
  waitForFramesReady,
  waitForPinState,
  writeCommentCollection,
} from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const HOT = 'checks-comment-targets--hot-label';
const BUTTON = 'example-button--primary';
const index = await (await fetch(`${SB}/index.json`)).json();
for (const id of [HOT, BUTTON]) if (!index.entries[id]) throw new Error(`No story ${id}`);

// Pinned to the button when it said "Publish"; the story's button says "Save draft" now (an agent renamed it).
const target = {
  storyId: HOT,
  title: index.entries[HOT].title,
  importPath: index.entries[HOT].importPath,
  selector: 'button.publish',
  html: '<button class="publish">Publish</button>',
  text: 'Publish',
  role: 'button',
  name: 'Publish',
};
await writeCommentCollection({
  items: [
    { id: 'hot', storyId: HOT, position: { x: 0, y: 0 } },
    { id: 'button', storyId: BUTTON, position: { x: 700, y: 0 } },
  ],
  threads: [
    {
      id: 'canvas-renamed',
      author: 'user',
      body: 'Call this Save draft',
      status: 'open',
      anchor: { type: 'element', itemId: 'hot', target, point: { u: 0.5, v: 0.5, x: 40, y: 60 } },
      createdAt: '2026-12-01T09:00:00.000Z',
      replies: [{ id: 'r1', author: 'agent', body: 'Renamed it.', createdAt: '2026-12-01T09:05:00.000Z' }],
    },
  ],
});

/** Calls a tool on the addon's MCP endpoint, as a coding agent would. */
async function mcp(name, args) {
  const response = await fetch(`${SB}/colab/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await response.json();
  if (body.error || body.result?.isError) throw new Error(`${name}: ${JSON.stringify(body.error ?? body.result)}`);
  return JSON.parse(body.result.content.map((part) => part.text ?? '').join('\n'));
}
const agentMatch = async () =>
  (await mcp('list_threads', { collectionId: COLLECTION_ID })).threads.find(
    ({ threadId }) => threadId === 'canvas-renamed',
  )?.location.match;
const waitForAgentMatch = async (state, timeout = 10000) => {
  const end = Date.now() + timeout;
  let match = await agentMatch();
  while (match?.state !== state && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    match = await agentMatch();
  }
  return match;
};
const anchor = () => readCollection().threads[0].anchor;

const { browser, page, errors } = await launch({ dpr: 2, width: 1400, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const row = preview.locator('[data-colab-thread-row="canvas-renamed"]');
const repin = preview.locator('[data-colab-repin]');
const hint = preview.locator('[data-colab-repin-hint]');

await savedPaused(page);
await page.goto(COLLECTION_URL);
await waitForCollection(page, 2);
await waitForFramesReady(page);
if (!(await commentMode(page))) await preview.locator('[data-colab-comments-toggle]').press('c');
await preview.locator('[data-colab-comments-toggle]').click();

// --- Detached ------------------------------------------------------------------------------------------------
await waitForPinState(page, 'canvas-renamed', 'detached');
check('the pin is detached', true);
const missing = await waitForAgentMatch('missing');
check('the agent is told missing', missing?.state === 'missing', missing);
await row.waitFor();
check('the row says its element is not found', (await row.textContent()).includes('Not found in its story'));
await row.click();
await repin.waitFor();
await page.screenshot({ path: `${OUT}/canvas-repin-detached.png` });

// --- Escape stops re-pinning, the thread stays open -----------------------------------------------------------
await repin.click();
await hint.waitFor();
await page.keyboard.press('Escape');
await hint.waitFor({ state: 'detached' });
check(
  'Escape stops re-pinning and keeps the thread open',
  (await row.getAttribute('aria-expanded')) === 'true' &&
    (await commentMode(page)) &&
    anchor().target.text === 'Publish',
);

// --- Another story is refused ---------------------------------------------------------------------------------
await repin.click();
await hint.waitFor();
await page.screenshot({ path: `${OUT}/canvas-repin-picking.png` });
check(
  'the thread’s card is out of the way while picking',
  (await preview.locator('[data-colab-discussion]').count()) === 0,
);
await showItem(page, 'button');
const other = await storyElement(page, 'button', { selector: '#storybook-root button' });
await page.mouse.move(other.element.x, other.element.y);
await page.waitForTimeout(120);
await page.mouse.click(other.element.x, other.element.y);
await preview.locator('[data-colab-notice]').waitFor({ timeout: 5000 });
check(
  'an element of another story is refused with a notice, and re-pinning goes on',
  /Pick an element in the story the comment is about/.test(
    await preview.locator('[data-colab-notice]').textContent(),
  ) &&
    (await hint.count()) === 1 &&
    anchor().target.text === 'Publish',
);
check(
  'and no thread was started',
  readCollection().threads.length === 1 && (await preview.locator('[data-colab-draft]').count()) === 0,
);

// --- Re-pin ---------------------------------------------------------------------------------------------------
await showItem(page, 'hot');
const hot = await storyElement(page, 'hot', { selector: '#storybook-root button' });
await page.mouse.move(hot.element.x, hot.element.y);
await page.waitForTimeout(120);
await page.mouse.click(hot.element.x, hot.element.y);
await hint.waitFor({ state: 'detached' });
const end = Date.now() + 5000;
while (anchor().target.text !== 'Save draft' && Date.now() < end) await page.waitForTimeout(50);
const saved = readCollection().threads[0];
check('the thread now points at the button as it is', saved.anchor.target.text === 'Save draft', saved.anchor);
check(
  'with the same item, story, text, replies and status',
  saved.anchor.itemId === 'hot' &&
    saved.anchor.target.storyId === HOT &&
    saved.body === 'Call this Save draft' &&
    saved.replies.length === 1 &&
    saved.status === 'open',
  saved,
);
check('and no other thread was started', readCollection().threads.length === 1);
await waitForPinState(page, 'canvas-renamed', 'attached');
check('its pin attaches', true);
const matched = await waitForAgentMatch('matched');
check('the agent is told matched', matched?.state === 'matched', matched);
check('the row no longer says not found', !(await row.textContent()).includes('Not found'));
check('Re-pin is gone', (await repin.count()) === 0);
await page.screenshot({ path: `${OUT}/canvas-repin-done.png` });

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
