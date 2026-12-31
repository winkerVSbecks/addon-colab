// Comments without the thread sidebar: the toolbar's sidebar button closes it and
// leaves pins, comment mode and the open thread as they are.
// - closed, a pin opens its whole discussion: reply, R to resolve, Escape to the conversation and then back to the pin;
// - a half-written reply is the same text in the card and in the sidebar;
// - J and K go between the threads that have pins, and focus lands in the discussion;
// - a detached pin is re-pinned from its card;
// - the choice lasts across a reload and is not written to the collection;
// - the toolbar still fits a narrow page.
// Run with `pnpm check:browser thread-list`.
import {
  SB,
  COLLECTION_URL,
  check,
  done,
  launch,
  readCollection,
  savedPaused,
  waitForCollection,
} from './collection-lib.mjs';
import { commentMode, storyElement, waitForFramesReady, writeCommentCollection } from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const HOT = 'checks-comment-targets--hot-label';
const BUTTON = 'example-button--primary';
const at = (minute) => new Date(Date.parse('2026-12-01T09:00:00.000Z') + minute * 60_000).toISOString();
const thread = (id, minute, anchor, replies = []) => ({
  id,
  author: 'user',
  body: `About ${id}`,
  status: 'open',
  anchor,
  createdAt: at(minute),
  replies,
});
const { title, importPath } = (await (await fetch(`${SB}/index.json`)).json()).entries[HOT];
const target = {
  storyId: HOT,
  title,
  importPath,
  selector: 'button.publish',
  html: '<button class="publish">Publish</button>',
  text: 'Publish',
  role: 'button',
  name: 'Publish',
};
await writeCommentCollection({
  view: 'canvas',
  items: [
    { id: 'hot', storyId: HOT, position: { x: 0, y: 0 } },
    { id: 'button', storyId: BUTTON, position: { x: 700, y: 0 } },
  ],
  threads: [
    thread('everything', 0, { type: 'collection' }),
    thread('gone', 1, { type: 'element', itemId: 'hot', target }),
    thread('first', 2, { type: 'story', itemId: 'button', storyId: BUTTON, x: 30, y: 20 }, [
      { id: 'r1', author: 'agent', body: 'Like this?', createdAt: at(3) },
    ]),
    thread('second', 4, { type: 'story', itemId: 'button', storyId: BUTTON, x: 160, y: 20 }),
  ],
});

const { browser, page, errors } = await launch({ dpr: 1, width: 1400, height: 900 });
page.setDefaultTimeout(8000);
const preview = page.frameLocator('#storybook-preview-iframe');
const sidebar = preview.locator('[data-colab-thread-sidebar]');
const comments = preview.locator('[data-colab-comments-toggle]');
const list = preview.locator('[data-colab-thread-list-toggle]');
const card = (id) => preview.locator(`[data-colab-discussion="${id}"]`);
const cards = preview.locator('[data-colab-discussion]');
const pin = (id) => preview.locator(`[data-colab-pin="${id}"]`);
const saved = (id) => readCollection().threads.find((t) => t.id === id);
const pressed = (toggle) => toggle.getAttribute('aria-checked');
const focused = (locator) => locator.evaluate((el) => el === el.ownerDocument.activeElement);
async function until(read, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await read()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

try {
  await savedPaused(page);
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 2);
  await waitForFramesReady(page);

  // ---- Closing it ----------------------------------------------------------------------------------------
  await comments.click();
  await sidebar.waitFor();
  check('Comments shows the sidebar until it is closed', (await pressed(list)) === 'true');
  await pin('first').click();
  await card('first').waitFor();
  const reply = card('first').locator('[data-colab-composer="pin-reply"]');
  await reply.fill('Half a reply');
  const file = JSON.stringify(readCollection());
  await list.click();
  await sidebar.waitFor({ state: 'detached' });
  check(
    'its button closes the sidebar only: pins, comment mode and the open thread stay',
    (await commentMode(page)) &&
      (await pressed(comments)) === 'true' &&
      (await pressed(list)) === 'false' &&
      (await preview.locator('[data-colab-pin]').count()) === 3 &&
      (await cards.count()) === 1 &&
      (await card('first').isVisible()),
  );
  check('a half-written reply goes on in the card', (await reply.inputValue()) === 'Half a reply');
  await reply.fill('Half a reply, longer');
  await list.click();
  await sidebar.waitFor();
  check(
    'and in the sidebar once it is back',
    (await sidebar.locator('[data-colab-composer="reply"]').inputValue()) === 'Half a reply, longer' &&
      (await cards.count()) === 1,
  );
  check(
    'the toolbar has the only button for it',
    (await preview.getByRole('button', { name: /thread sidebar/i }).count()) +
      (await preview.getByRole('switch', { name: /thread sidebar/i }).count()) ===
      1,
  );
  await sidebar.locator('[data-colab-composer="reply"]').focus();
  await list.press('Enter');
  await sidebar.waitFor({ state: 'detached' });
  check(
    'from the keyboard it does the same and keeps focus',
    (await commentMode(page)) && (await card('first').isVisible()) && (await focused(list)),
  );
  check('the collection is not changed by it', JSON.stringify(readCollection()) === file);

  // ---- The thread at its pin -------------------------------------------------------------------------------
  check(
    'the card has the whole conversation',
    (await card('first').locator('[data-pin-messages] p').allTextContents()).join() === 'About first,Like this?',
  );
  await reply.press('Enter');
  check('a reply is saved', await until(() => saved('first').replies.at(-1).body === 'Half a reply, longer'));
  check('and its box is empty again', await until(async () => (await reply.inputValue()) === ''));
  await reply.fill('Not sent');
  await reply.press('Escape');
  check(
    'Escape in the reply box goes to the conversation, and keeps the thread and the text',
    (await focused(card('first').locator('[data-pin-messages]'))) && (await reply.inputValue()) === 'Not sent',
  );
  await reply.fill('');
  await card('first').locator('[data-pin-messages]').focus();
  // A pinch arrives as Ctrl+wheel. Over the card it zooms the canvas, and never the page with the card in it.
  const zoomed = await card('first').evaluate((el) => {
    const doc = el.ownerDocument;
    const level = () => doc.querySelector('[data-colab-zoom-level]').getAttribute('data-colab-zoom-level');
    const before = level();
    const box = el.getBoundingClientRect();
    const wheel = (init) =>
      !el.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: box.x + 20,
          clientY: box.y + 60,
          deltaY: -10,
          ...init,
        }),
      );
    const taken = wheel({ ctrlKey: true });
    const scrolled = wheel({});
    return new Promise((resolve) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve({ taken, scrolled, before: Number(before), after: Number(level()) })),
      ),
    );
  });
  check(
    'a pinch over the card zooms the canvas, not the page, and scrolling stays in the card',
    zoomed.taken && !zoomed.scrolled && zoomed.after > zoomed.before,
    zoomed,
  );
  await page.keyboard.press('Escape');
  await cards.waitFor({ state: 'detached' });
  check('Escape closes the thread and goes back to its pin', await focused(pin('first')));
  check('comment mode stays on', await commentMode(page));

  // ---- J and K ---------------------------------------------------------------------------------------------
  const order = [];
  for (const id of ['gone', 'first', 'second', 'gone']) {
    await page.keyboard.press('j');
    if (await until(async () => (await card(id).count()) === 1)) order.push(id);
  }
  check('J goes through the threads that have pins', order.join() === 'gone,first,second,gone', order);
  await page.keyboard.press('k');
  await card('second').waitFor();
  check('and focus lands in the discussion', await until(() => focused(card('second').locator('[data-pin-messages]'))));
  check('without bringing the sidebar back', (await sidebar.count()) === 0);
  await page.keyboard.press('r');
  check('R resolves it', await until(() => saved('second').status === 'resolved'));
  check('and closes it', await until(async () => (await cards.count()) === 0));

  // ---- Re-pin ----------------------------------------------------------------------------------------------
  // From the keyboard: J and K have taken the canvas away from it.
  await page.keyboard.press('j');
  await card('gone').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/thread-list-closed.png` });
  await card('gone').locator('[data-colab-repin]').click();
  const hint = preview.locator('[data-colab-repin-hint]');
  await hint.waitFor();
  await page.screenshot({ path: `${OUT}/thread-list-repin.png` });
  check('Re-pin hides the card and says what to do', (await cards.count()) === 0 && (await sidebar.count()) === 0);
  const { element } = await storyElement(page, 'hot', { selector: '#storybook-root button' });
  await page.mouse.move(element.x, element.y);
  await page.waitForTimeout(120);
  await page.mouse.click(element.x, element.y);
  await card('gone').waitFor();
  check(
    'picking an element re-pins it',
    saved('gone').anchor.target.text !== 'Publish' &&
      (await hint.count()) === 0 &&
      (await until(async () => (await card('gone').locator('[data-colab-repin]').count()) === 0)),
  );

  // ---- Remembered ------------------------------------------------------------------------------------------
  await page.reload();
  await waitForCollection(page, 2);
  await waitForFramesReady(page);
  await comments.click();
  await pin('first').waitFor();
  await page.waitForTimeout(300);
  check('a reload keeps it closed', (await sidebar.count()) === 0 && (await pressed(list)) === 'false');
  await comments.click();
  await pin('first').waitFor({ state: 'detached' });
  await list.click();
  await sidebar.waitFor();
  check('with Comments off, its button shows both', await commentMode(page));

  // ---- Narrow ----------------------------------------------------------------------------------------------
  const outside = [];
  for (const width of [900, 700, 640, 520, 440, 400, 320, 300]) {
    // The width of the bar itself, whatever Storybook's own sidebar takes.
    const spill = await preview.locator('[data-colab-collection-toolbar]').evaluate((bar, width) => {
      bar.style.width = `${width}px`;
      const edge = bar.getBoundingClientRect().right;
      const last = bar.querySelector('[data-colab-thread-list-toggle]').getBoundingClientRect().right;
      const title = (
        bar.querySelector('[data-colab-collection-menu]') ?? bar.firstElementChild
      ).getBoundingClientRect();
      const out = { width, spill: Math.round(last - edge), name: Math.round(title.width) };
      bar.style.width = '';
      return out;
    }, width);
    outside.push(spill);
  }
  check(
    'the toolbar’s buttons fit down to 300px',
    outside.every(({ spill, name }) => spill <= 0 && name >= 30),
    outside,
  );
  console.log(JSON.stringify(outside));
  check('no page errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
done();
