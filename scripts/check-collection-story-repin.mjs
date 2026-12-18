// A detached comment on a story page (issue #7):
// - the story page tells the dev server whether each open thread's element is found, with the Comments tab
//   not showing and no collection page open, so the agent tools (list_threads over /colab/mcp) say `missing`;
// - the expanded thread offers Re-pin; picking an element replaces its target in the collection file, and
//   keeps its text and replies;
// - a press on empty space while re-pinning changes nothing, and Escape gives up;
// - once re-pinned, the agent tools say `matched`, and the thread has its mark again;
// - an element hidden with display: none is listed as not found and reported `missing`.
// Writes screenshots to $OUT. Run with `pnpm check:browser story-repin`.
import { check, COLLECTION_ID, done, launch, readCollection, SB } from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const HOT = 'checks-comment-targets--hot-label';
const index = await (await fetch(`${SB}/index.json`)).json();
if (!index.entries[HOT]) throw new Error(`No story ${HOT}`);

const ITEM = `item-${HOT}`;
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
  items: [{ id: ITEM, storyId: HOT, position: { x: 0, y: 0 } }],
  threads: [
    {
      id: 'renamed',
      author: 'user',
      body: 'Call this Save draft',
      status: 'open',
      anchor: { type: 'element', itemId: ITEM, target, point: { u: 0.5, v: 0.5, x: 40, y: 60 } },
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
  (await mcp('list_threads', { collectionId: COLLECTION_ID })).threads.find(({ threadId }) => threadId === 'renamed')
    ?.location.match;
const waitForAgentMatch = async (state, timeout = 10000) => {
  const end = Date.now() + timeout;
  let match = await agentMatch();
  while (match?.state !== state && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    match = await agentMatch();
  }
  return match;
};

check('before any page has looked, the agent is told unchecked', (await agentMatch())?.state === 'unchecked');

const { browser, page, errors } = await launch({ dpr: 2, width: 1400, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const panel = page.locator('[data-colab-comments-panel]');
const row = panel.locator('[data-colab-thread-row="renamed"]');

// --- The story page reports, with another tab showing -------------------------------------------------------
await page.goto(`${SB}/?path=/story/${HOT}`);
await preview.getByRole('button', { name: 'Save draft' }).waitFor();
await page.getByRole('tab', { name: /^Controls/ }).click();
const missing = await waitForAgentMatch('missing');
check(
  'the story page tells the agent the pin is detached, Comments tab not showing',
  missing?.state === 'missing',
  missing,
);

// --- Re-pin --------------------------------------------------------------------------------------------------
await page.getByRole('tab', { name: /^Comments/ }).click();
await row.waitFor();
check('the row says its element is not found', (await row.textContent()).includes('Not found on this page'));
await row.click();
const repin = panel.locator('[data-colab-repin]');
await repin.waitFor();
await page.screenshot({ path: `${OUT}/story-repin-detached.png` });

// Escape gives up.
await repin.click();
await panel.locator('[data-colab-repin-hint]').waitFor();
await page.keyboard.press('Escape');
await panel.locator('[data-colab-repin-hint]').waitFor({ state: 'detached' });
check('Escape gives up the re-pin', readCollection().threads[0].anchor.target.selector === 'button.publish');

await repin.click();
await panel.locator('[data-colab-repin-hint]').waitFor();
await page.screenshot({ path: `${OUT}/story-repin-picking.png` });
const surface = page.locator('[data-colab-story-commenting] [data-colab-comment-surface]');
await surface.waitFor();

/** The middle of an element of the story, on the manager page. */
const centreOf = async (selector) => {
  const frame = await page.locator('#storybook-preview-iframe').boundingBox();
  const box = await preview.locator(selector).boundingBox();
  // boundingBox() of a frame locator's element is already on the page.
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, frame };
};

// Empty space is not an element: picking goes on and nothing is written.
const empty = await centreOf('body');
await page.mouse.click(empty.frame.x + empty.frame.width - 40, empty.frame.y + empty.frame.height - 40);
await page.waitForTimeout(300);
check(
  'a press on empty space changes nothing, and picking goes on',
  readCollection().threads[0].anchor.target.selector === 'button.publish' &&
    (await panel.locator('[data-colab-repin-hint]').count()) === 1,
);
check('and opens no comment box', (await page.locator('[data-colab-story-commenting="draft"]').count()) === 0);

const button = await centreOf('#storybook-root button');
await page.mouse.click(button.x, button.y);
await panel.locator('[data-colab-repin-hint]').waitFor({ state: 'detached' });
const end = Date.now() + 5000;
while (readCollection().threads[0].anchor.target.text !== 'Save draft' && Date.now() < end)
  await page.waitForTimeout(50);
const saved = readCollection().threads[0];
check('the thread now points at the button as it is', saved.anchor.target.text === 'Save draft', saved.anchor);
check(
  'with its name and the same item, story, text and replies',
  saved.anchor.target.name === 'Save draft' &&
    saved.anchor.itemId === ITEM &&
    saved.anchor.target.storyId === HOT &&
    saved.body === 'Call this Save draft' &&
    saved.replies.length === 1 &&
    saved.status === 'open',
  saved,
);
check('and no other thread was started', readCollection().threads.length === 1);

const matched = await waitForAgentMatch('matched');
check('the agent is told the pin is on its element again', matched?.state === 'matched', matched);
await page.waitForFunction(
  () => !document.querySelector('[data-colab-thread-row="renamed"]')?.textContent.includes('Not found'),
  null,
  { timeout: 5000 },
);
check('the row no longer says not found', true);
check('Re-pin is gone', (await panel.locator('[data-colab-repin]').count()) === 0);
check('the thread has its mark again', (await panel.locator('[data-colab-mark-number]').count()) === 1);
await page.screenshot({ path: `${OUT}/story-repin-done.png` });

// An element that takes no space is listed as not found, and the agent hears the same.
const setDisplay = (display) =>
  preview.locator('#storybook-root button').evaluate((element, value) => (element.style.display = value), display);
await setDisplay('none');
const hiddenMatch = await waitForAgentMatch('missing');
check('a button hidden with display: none is detached for the agent', hiddenMatch?.state === 'missing', hiddenMatch);
check('and listed as not found', (await row.textContent()).includes('Not found on this page'));
await setDisplay('');
const shownMatch = await waitForAgentMatch('matched');
check('shown again, it is matched', shownMatch?.state === 'matched', shownMatch);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
