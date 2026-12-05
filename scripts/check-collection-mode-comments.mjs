// Threads on a story shown in its modes (src/collection-page/comments, `threadFrameMode`):
// - a thread started on one mode's frame ("dark desktop" of Example/Button › Themed) is written with
//   `anchor.mode`, and its pin is on that frame only, on the pressed button;
// - a thread from the file without a mode stays on the first mode's frame;
// - after a reload both pins are back on their frames;
// - the sidebar names the mode after the story;
// - choosing the mode's thread in the sidebar fits that mode's frame in the canvas area (at 100%),
//   not the whole group, and focuses its pin;
// - with modes hidden (the toolbar's Modes switch), the mode's thread has no pin and the sidebar says
//   its mode is not on the page; the thread without a mode is on the story's one frame.
// Run with `pnpm check:browser collection-mode-comments`.
import { COLLECTION_URL, check, done, launch, waitForCollection } from './collection-lib.mjs';
import {
  commentMode,
  pins,
  showItem,
  waitForFramesReady,
  waitForThreads,
  writeCommentCollection,
} from './comments-lib.mjs';

const ITEMS = [{ id: 'themed', storyId: 'example-button--themed' }];
await writeCommentCollection({
  items: ITEMS,
  threads: [
    {
      id: 'thread-plain',
      author: 'agent',
      body: 'A thread from before modes',
      status: 'open',
      anchor: { type: 'story', itemId: 'themed', storyId: 'example-button--themed', x: 4, y: 4 },
      createdAt: '2026-12-01T10:00:00.000Z',
      replies: [],
    },
  ],
});

const { browser, page, errors } = await launch({ dpr: 1, width: 2200, height: 1100 });
const preview = page.frameLocator('#storybook-preview-iframe');
const MODE = 'dark desktop';

/** The page box of the button inside one mode's frame. */
const buttonIn = (mode) =>
  page.evaluate((mode) => {
    const outer = document.querySelector('#storybook-preview-iframe');
    const o = outer.getBoundingClientRect();
    const doc = outer.contentDocument;
    const iframe = doc.querySelector(`[data-colab-item="themed"] [data-colab-mode="${mode}"] iframe`);
    const button = iframe?.contentDocument?.querySelector('#storybook-root button');
    if (!button) return null;
    const f = iframe.getBoundingClientRect();
    const scale = f.width / iframe.offsetWidth;
    const b = button.getBoundingClientRect();
    return {
      left: o.left + f.left + b.left * scale,
      top: o.top + f.top + b.top * scale,
      right: o.left + f.left + b.right * scale,
      bottom: o.top + f.top + b.bottom * scale,
    };
  }, mode);
/** Which mode frame a thread's pins are on (null for a frame without a mode). */
const pinModes = (threadId) =>
  page.evaluate((threadId) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return [...doc.querySelectorAll(`[data-colab-pin="${threadId}"]`)].map(
      (pin) => pin.closest('[data-colab-mode]')?.getAttribute('data-colab-mode') ?? null,
    );
  }, threadId);
const waitForPins = (threadId) =>
  page.waitForFunction(
    (threadId) =>
      !!document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector(`[data-colab-pin="${threadId}"]`),
    threadId,
    { timeout: 15000, polling: 100 },
  );
const rowAbout = (threadId) => preview.locator(`[data-colab-thread-row="${threadId}"]`).getAttribute('aria-label');
/** Turns Comments (the thread sidebar and comment mode) on. */
const commentsOn = async () => {
  if (!(await commentMode(page))) await preview.locator('[data-colab-comments-toggle]').click();
  await preview.locator('[data-colab-thread-list]').waitFor({ timeout: 5000 });
};
/** Pans the canvas so one mode's frame starts at the canvas area's top-left (as `showItem` does). */
const showMode = (mode) =>
  page.evaluate((mode) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const canvas = doc.querySelector('[data-colab-canvas]').getBoundingClientRect();
    const frame = doc.querySelector(`[data-colab-item="themed"] [data-colab-mode="${mode}"]`).getBoundingClientRect();
    const dx = frame.left - (canvas.left + 24);
    const dy = frame.top - (canvas.top + 24);
    doc.querySelector('[data-colab-canvas]').dispatchEvent(new CustomEvent('colab-pan-by', { detail: { dx, dy } }));
  }, mode);
/** The canvas area, one mode's frame, the zoom and the focused pins, in the collection page's pixels. */
const measure = (mode) =>
  page.evaluate((mode) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const box = (element) => {
      const r = element.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    return {
      canvas: box(doc.querySelector('[data-colab-canvas]')),
      frame: box(doc.querySelector(`[data-colab-item="themed"] [data-colab-mode="${mode}"]`)),
      group: box(doc.querySelector('[data-colab-item="themed"]')),
      zoom: Number(doc.querySelector('[data-colab-zoom-level]').getAttribute('data-colab-zoom-level')),
      focused: [...doc.querySelectorAll('[data-colab-pin-focused]')].map((pin) => pin.getAttribute('data-colab-pin')),
    };
  }, mode);
const inside = (inner, outer, slack = 1) =>
  inner.left >= outer.left - slack &&
  inner.top >= outer.top - slack &&
  inner.right <= outer.right + slack &&
  inner.bottom <= outer.bottom + slack;

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 4);
  await page.waitForFunction(
    () =>
      document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelectorAll('[data-colab-item="themed"] [data-colab-mode]').length === 4,
    null,
    { timeout: 30000 },
  );
  await waitForFramesReady(page);

  await waitForPins('thread-plain');
  check(
    'a thread without a mode is on the first mode frame',
    JSON.stringify(await pinModes('thread-plain')) === '["light mobile"]',
    await pinModes('thread-plain'),
  );

  // Start a thread on the dark desktop frame's button (Comments on, the frame panned into view).
  await commentsOn();
  await showMode(MODE);
  await page.waitForTimeout(400);
  check('comment mode is on', await commentMode(page));
  const button = await buttonIn(MODE);
  check('the dark desktop frame has rendered its button', !!button, button);
  const point = { x: (button.left + button.right) / 2, y: (button.top + button.bottom) / 2 };
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(150);
  await page.mouse.click(point.x, point.y);
  const composer = preview.locator('[data-colab-composer="thread"]');
  await composer.waitFor({ timeout: 5000 });
  const label = await preview.locator('[data-colab-draft] > span').first().textContent();
  check('the composer names the mode', label.includes(`· ${MODE}`), label);
  await composer.fill('Too little contrast in dark');
  await preview.locator('[data-colab-submit="thread"]').click();
  const threads = await waitForThreads(2);
  const made = threads.find((thread) => thread.id !== 'thread-plain');
  check(
    'the new thread is written with anchor.mode',
    made?.anchor.mode === MODE && made.anchor.type === 'element',
    made?.anchor,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await waitForPins(made.id);
  check(
    'its pin is on the dark desktop frame only',
    JSON.stringify(await pinModes(made.id)) === JSON.stringify([MODE]),
    await pinModes(made.id),
  );
  const [pin] = await pins(page, made.id);
  const again = await buttonIn(MODE);
  check(
    'its pin sits at the button’s top-right corner',
    !!pin && pin.state === 'attached' && Math.abs(pin.left - again.right) <= 2,
    { pin, button: again },
  );

  // Reload: both pins come back on their frames.
  await page.reload();
  await waitForCollection(page, 4);
  await waitForFramesReady(page);
  // The tab keeps its pan, and frames far from view unload: show each frame before its pin.
  await showMode(MODE);
  await waitForPins(made.id);
  check(
    'after a reload the mode thread is on the dark desktop frame',
    JSON.stringify(await pinModes(made.id)) === JSON.stringify([MODE]),
    await pinModes(made.id),
  );
  await showMode('light mobile');
  await waitForPins('thread-plain');
  check(
    'after a reload the plain thread is on the first frame',
    JSON.stringify(await pinModes('thread-plain')) === '["light mobile"]',
    await pinModes('thread-plain'),
  );

  await commentsOn();
  const about = await rowAbout(made.id);
  check(
    'the sidebar names the mode after the story',
    about?.includes(`· ${MODE}`) && !about.includes('not on the page'),
    about,
  );

  // Choosing the mode's thread fits its frame, not the whole group. Start with the frame out of view.
  await showMode('light mobile');
  await page.waitForTimeout(300);
  await preview.locator(`[data-colab-thread-row="${made.id}"]`).click();
  await page.waitForFunction(
    (id) =>
      !!document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector(`[data-colab-pin="${id}"][data-colab-pin-focused]`),
    made.id,
    { timeout: 15000, polling: 50 },
  );
  await page.waitForTimeout(500);
  const fitted = await measure(MODE);
  check('choosing the mode thread puts its frame inside the canvas area', inside(fitted.frame, fitted.canvas), fitted);
  check(
    'it fits the mode frame, not the group (the group is wider than the area)',
    fitted.zoom === 1 && fitted.group.right - fitted.group.left > fitted.canvas.right - fitted.canvas.left,
    fitted,
  );
  check('its pin is focused', fitted.focused.join() === made.id, fitted.focused);

  // Modes hidden: the story is one frame; the mode's thread is not on the page.
  await preview.locator('[data-colab-modes-toggle]').click();
  await page.waitForFunction(
    () =>
      !document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-item="themed"] [data-colab-mode]'),
  );
  // Panned to where the dark desktop frame was: bring the one frame into view so it loads.
  await showItem(page, 'themed');
  await waitForPins('thread-plain');
  check('with modes hidden the mode thread has no pin', (await pins(page, made.id)).length === 0);
  check(
    'with modes hidden the plain thread is on the one frame',
    JSON.stringify(await pinModes('thread-plain')) === '[null]',
    await pinModes('thread-plain'),
  );
  const hidden = await rowAbout(made.id);
  check('the sidebar says the mode is not on the page', hidden?.includes(`${MODE} (mode not on the page)`), hidden);
  await preview.locator('[data-colab-modes-toggle]').click();
} finally {
  await browser.close();
}
check('no page errors', errors.length === 0, errors);
done();
