// Comment fixes from the V2-6 verification (src/canvas-page/comments):
// - a thread an agent starts on an element with a selector only (start_thread writes empty html and
//   text) gets its pin on that element when the selector matches exactly one, and the page fills in
//   the element's html, text, role and name in the file; with several matches the pin is detached
//   and nothing is filled in.
// Run with `pnpm check:browser collection-comments-fixes`.
import { CANVAS_URL, check, done, launch, readCanvas, waitForCollection } from './collection-lib.mjs';
import { elementPinCheck, pins, showItem, waitForFramesReady, waitForPinState, writeCommentCanvas } from './comments-lib.mjs';

const TALL = 'checks-comment-targets--tall-list';
const BUTTON = 'example-button--primary';

/** What start_thread stores for `{ selector }` alone (src/server/mcp/tools.ts, resolveAnchor). */
const bareTarget = (storyId, title, importPath, selector) => ({
  storyId,
  title,
  importPath,
  selector,
  html: '',
  text: '',
});
const thread = (id, anchor) => ({
  id,
  author: 'agent',
  body: `Thread ${id}`,
  status: 'open',
  anchor,
  createdAt: '2026-12-01T10:00:00.000Z',
  replies: [],
});

const ITEMS = [
  { id: 'button', storyId: BUTTON },
  { id: 'tall', storyId: TALL },
];
await writeCommentCanvas({
  items: ITEMS,
  view: 'rows',
  threads: [
    thread('thread-unique', {
      type: 'element',
      itemId: 'button',
      target: bareTarget(BUTTON, 'Example/Button', './src/stories/Button.stories.ts', 'button'),
    }),
    thread('thread-several', {
      type: 'element',
      itemId: 'tall',
      target: bareTarget(TALL, 'Checks/Comment targets', './scripts/fixtures/CommentTargets.stories.tsx', 'li button'),
    }),
    thread('thread-one-row', {
      type: 'element',
      itemId: 'tall',
      target: bareTarget(
        TALL,
        'Checks/Comment targets',
        './scripts/fixtures/CommentTargets.stories.tsx',
        'li:nth-of-type(2) > button',
      ),
    }),
  ],
});

const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });

const targetOf = (id) => readCanvas().threads.find((entry) => entry.id === id)?.anchor.target;
async function waitForFill(id, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (targetOf(id)?.html) return targetOf(id);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return targetOf(id);
}

try {
  await page.goto(CANVAS_URL);
  await waitForCollection(page, ITEMS.length);
  await waitForFramesReady(page);

  // ---- Agent threads with a selector only -------------------------------------------------------
  await showItem(page, 'button');
  await waitForPinState(page, 'thread-unique', 'attached').catch(() => undefined);
  const unique = await elementPinCheck(page, 'thread-unique', 'button', { selector: 'button', text: 'Button' });
  check('an agent thread with only a unique selector has its pin on the element', unique.ok, unique);
  const filled = await waitForFill('thread-unique');
  check(
    'the page fills in its html, text, role and name in the file (selector kept)',
    filled?.selector === 'button' &&
      filled.html.startsWith('<button') &&
      filled.text === 'Button' &&
      filled.role === 'button' &&
      filled.name === 'Button',
    filled,
  );

  await showItem(page, 'tall');
  await waitForPinState(page, 'thread-one-row', 'attached').catch(() => undefined);
  const row = await elementPinCheck(page, 'thread-one-row', 'tall', { selector: 'button', text: 'Open item 2' });
  check('a positional selector matching one element attaches there too', row.ok, row);
  const rowFilled = await waitForFill('thread-one-row');
  check(
    'and records its text and name, so it is matched strictly from now on',
    rowFilled?.text === 'Open item 2' && rowFilled.lookAlikes === undefined && rowFilled.name === 'Open item 2',
    rowFilled,
  );
  const [several] = await pins(page, 'thread-several');
  check('a selector matching several elements is never attached to one of them', several?.state === 'detached', several);
  await page.waitForTimeout(500);
  check('and nothing is filled in for it', targetOf('thread-several')?.html === '', targetOf('thread-several'));

  await page.reload();
  await waitForCollection(page, ITEMS.length);
  await waitForFramesReady(page);
  await showItem(page, 'button');
  await waitForPinState(page, 'thread-unique', 'attached').catch(() => undefined);
  const again = await elementPinCheck(page, 'thread-unique', 'button', { selector: 'button', text: 'Button' });
  check('after a reload, the filled-in thread is still on its element', again.ok, again);

  check('no page errors', errors.length === 0, errors.list?.() ?? errors);
} finally {
  await browser.close();
}
done();
