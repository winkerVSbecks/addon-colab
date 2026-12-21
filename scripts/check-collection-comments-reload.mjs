// Comment pins when a story frame's document goes away and comes back (src/collection-page/comments):
// - threads already in the file (as an agent's start_thread writes them) get their pins on load;
// - hot reload: the story file changes the pinned button's label (scripts/fixtures/
//   CommentTargets.stories.tsx, HOT_LABEL). The frozen frame reloads, the live one re-renders in
//   place; on both the pin detaches (dashed, in the frame's corner) because its element is gone.
//   Putting the label back attaches both pins to the button again;
// - a frame far from view unloads (no iframe), its header still shows its thread count, and when it
//   is scrolled back and loads again its pin is back on the element.
// Stories start paused (as a deliberate Pause) and Comments is turned on, so pins show.
// Rewrites the fixture and puts it back, also when the check fails.
// Run with `pnpm check:browser collection-comments-reload`.
import { readFileSync, writeFileSync } from 'node:fs';

import { COLLECTION_URL, check, done, launch, savedPaused, waitForCollection } from './collection-lib.mjs';
import {
  commentMode,
  elementPinCheck,
  pins,
  showItem,
  storyElement,
  waitForFramesReady,
  waitForPinState,
  writeCommentCollection,
} from './comments-lib.mjs';

const FIXTURE = new URL('./fixtures/CommentTargets.stories.tsx', import.meta.url);
const ORIGINAL = readFileSync(FIXTURE, 'utf8');
const LABEL_LINE = "const HOT_LABEL = 'Save draft';";
if (!ORIGINAL.includes(LABEL_LINE)) throw new Error(`${FIXTURE.pathname} no longer has the line ${LABEL_LINE}`);

const HOT = 'checks-comment-targets--hot-label';
const hotTarget = {
  storyId: HOT,
  title: 'Checks/Comment targets',
  importPath: './scripts/fixtures/CommentTargets.stories.tsx',
  selector: 'button',
  html: '<button type="button">Save draft</button>',
  text: 'Save draft',
  role: 'button',
  name: 'Save draft',
};
const buttonTarget = {
  storyId: 'example-button--primary',
  title: 'Example/Button',
  importPath: './src/stories/Button.stories.ts',
  selector: 'button.storybook-button--primary',
  html: '<button type="button" class="storybook-button storybook-button--medium storybook-button--primary">Button</button>',
  text: 'Button',
  role: 'button',
  name: 'Button',
};
const thread = (id, anchor) => ({
  id,
  author: 'agent',
  body: `Thread ${id}`,
  status: 'open',
  anchor,
  createdAt: '2026-12-01T10:00:00.000Z',
  replies: [],
});
const FILLERS = Array.from({ length: 24 }, (_, index) => ({
  id: `filler-${index}`,
  storyId: ['example-button--secondary', 'example-button--large', 'example-button--small'][index % 3],
}));
const ITEMS = [
  { id: 'frozen', storyId: HOT },
  { id: 'live', storyId: HOT },
  { id: 'button', storyId: 'example-button--primary' },
  ...FILLERS,
];
await writeCommentCollection({
  items: ITEMS,
  view: 'rows',
  threads: [
    thread('thread-frozen', { type: 'element', itemId: 'frozen', target: hotTarget }),
    thread('thread-live', { type: 'element', itemId: 'live', target: hotTarget }),
    thread('thread-button', { type: 'element', itemId: 'button', target: buttonTarget }),
  ],
});

const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
// Every story starts paused (a deliberate Pause): without it stories become interactive (Auto) once
// the canvas settles, and the check needs a frozen frame next to the one it makes Live.
await savedPaused(page);
// Two kinds of console noise come with a hot update, both from Storybook rather than CoLab (#67):
// - It reloads every paused frame (frozen-update.ts) while Storybook's preview in the outgoing
//   document is fetching index.json for the same update. Storybook logs the aborted fetch as
//   "Error loading story index:" then "TypeError: Failed to fetch" (with or without a stack). Each
//   aborted index.json fetch in a paused frame excuses one such pair.
// - Storybook's React renderer re-renders the collection story inside an async act(), which sets
//   IS_REACT_ACT_ENVIRONMENT for the whole document (about a second, starting a second or more after
//   the write), so a comment layer updating from a frame's load event meanwhile gets React's "not
//   wrapped in act(...)" warning. Excused for FrameComments within 8 seconds of a write.
// Any other error, or the same ones at another time, still fails the check.
let abortedIndexFetches = 0;
page.on('requestfailed', (request) => {
  const frame = request.frame().url();
  if (new URL(request.url()).pathname === '/index.json' && new URL(frame).searchParams.get('freeze') === 'finished')
    abortedIndexFetches += 1;
});
const writes = [];
const writeFixture = (text) => {
  writes.push(Date.now());
  writeFileSync(FIXTURE, text);
};
const isActWarning = (text) => text.includes('not wrapped in act(') && text.includes('FrameComments');
let actWarningsNearWrites = 0;
page.on('console', (message) => {
  const now = Date.now();
  if (
    message.type() === 'error' &&
    isActWarning(message.text()) &&
    writes.some((at) => now - at >= 0 && now - at < 8000)
  )
    actWarningsNearWrites += 1;
});
const unexcused = () => {
  let headers = abortedIndexFetches,
    causes = abortedIndexFetches,
    acts = actWarningsNearWrites;
  return errors.list().filter((text) => {
    if (headers > 0 && text === 'Error loading story index:') return ((headers -= 1), false);
    const fetchFailed =
      text === 'TypeError: Failed to fetch' ||
      (text.startsWith('TypeError: Failed to fetch\n') && text.includes('getStoryIndexFromServer'));
    if (causes > 0 && fetchFailed) return ((causes -= 1), false);
    if (acts > 0 && isActWarning(text)) return ((acts -= 1), false);
    return true;
  });
};
const preview = page.frameLocator('#storybook-preview-iframe');
const SAVE = { selector: 'button', text: 'Save draft' };

const mark = (itemId) =>
  page.evaluate((itemId) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    doc.querySelector(`[data-colab-item="${itemId}"] iframe`).contentWindow.__colabMark = 'kept';
  }, itemId);
const marked = (itemId) =>
  page.evaluate((itemId) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return doc.querySelector(`[data-colab-item="${itemId}"] iframe`)?.contentWindow?.__colabMark === 'kept';
  }, itemId);
const buttonText = (itemId) =>
  page.evaluate((itemId) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return doc
      .querySelector(`[data-colab-item="${itemId}"] iframe`)
      ?.contentDocument?.querySelector('#storybook-root button')?.textContent;
  }, itemId);

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, ITEMS.length);
  await waitForFramesReady(page);
  await preview.locator('[data-colab-item="live"] [data-story-frame-live-toggle]').click();
  await page.waitForFunction(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const frame = doc.querySelector('[data-colab-item="live"] [data-story-frame]');
    return frame.hasAttribute('data-story-frame-live') && frame.getAttribute('data-story-frame-status') === 'ready';
  });
  await page.waitForTimeout(500);
  // Pins show only while Comments is on.
  if (!(await commentMode(page))) await preview.locator('[data-colab-comments-toggle]').click();

  for (const id of ['frozen', 'live', 'button']) {
    await showItem(page, id);
    const result = await elementPinCheck(
      page,
      `thread-${id}`,
      id,
      id === 'button' ? { selector: 'button', text: 'Button' } : SAVE,
    );
    check(`a thread from the file: its pin is on the element (${id})`, result.ok, result);
  }

  // ---- Hot reload -------------------------------------------------------------------------------------
  await showItem(page, 'frozen');
  await mark('frozen');
  await mark('live');
  writeFixture(ORIGINAL.replace(LABEL_LINE, "const HOT_LABEL = 'Publish now';"));
  await page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const text = (id) =>
        doc.querySelector(`[data-colab-item="${id}"] iframe`)?.contentDocument?.querySelector('#storybook-root button')
          ?.textContent;
      return text('frozen') === 'Publish now' && text('live') === 'Publish now';
    },
    null,
    { timeout: 30000, polling: 100 },
  );
  check(
    'the hot reload changed the button in both frames',
    (await buttonText('frozen')) === 'Publish now' && (await buttonText('live')) === 'Publish now',
  );
  console.log(
    `  (frozen frame reloaded: ${!(await marked('frozen'))}; live frame reloaded: ${!(await marked('live'))})`,
  );
  for (const id of ['frozen', 'live']) {
    await waitForPinState(page, `thread-${id}`, 'detached').catch(() => undefined);
    const [pin] = await pins(page, `thread-${id}`);
    const geo = await storyElement(page, id);
    check(
      `${id}: the element is gone, so the pin is detached in the frame's corner`,
      pin?.state === 'detached' && Math.abs(pin.left - geo.body.left) <= 1.5 && Math.abs(pin.top - geo.body.top) <= 1.5,
      { pin, body: geo.body },
    );
  }

  writeFixture(ORIGINAL);
  await page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const text = (id) =>
        doc.querySelector(`[data-colab-item="${id}"] iframe`)?.contentDocument?.querySelector('#storybook-root button')
          ?.textContent;
      return text('frozen') === 'Save draft' && text('live') === 'Save draft';
    },
    null,
    { timeout: 30000, polling: 100 },
  );
  for (const id of ['frozen', 'live']) {
    await waitForPinState(page, `thread-${id}`, 'attached').catch(() => undefined);
    const result = await elementPinCheck(page, `thread-${id}`, id, SAVE);
    check(`${id}: the label is back, and so is the pin on the button`, result.ok, result);
  }

  // ---- A frame that unloads and loads again -------------------------------------------------------
  const count = () =>
    page.evaluate(() =>
      document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-item="button"] [data-colab-thread-count]')
        ?.getAttribute('data-colab-thread-count'),
    );
  // Pan far away at 100%.
  await preview.locator('[data-colab-zoom="reset"]').click();
  await preview.locator('[data-colab-canvas]').focus();
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('Shift+ArrowDown');
  await page.waitForFunction(
    () =>
      !document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-item="button"] iframe'),
    null,
    { timeout: 15000 },
  );
  check('far from view, the frame unloads its story', true);
  check('its header still shows its thread count', (await count()) === '1', await count());
  check('its pin is not drawn while there is no story', (await pins(page, 'thread-button')).length === 0);
  await showItem(page, 'button');
  await waitForPinState(page, 'thread-button', 'attached').catch(() => undefined);
  const back = await elementPinCheck(page, 'thread-button', 'button', { selector: 'button', text: 'Button' });
  check('loaded again, its pin is back on the element', back.ok, back);

  check('no page errors', unexcused().length === 0, unexcused());
} finally {
  writeFileSync(FIXTURE, ORIGINAL);
  await browser.close();
}
done();
