// Pins on their own (Shift+C), against a real dev server:
// - on a fresh page it shows pins and nothing else: no sidebar, no comment mode, and the story still gets presses;
// - a pin opens its discussion with the story still clickable, and Shift+C works with focus in the story;
// - pins stay once Comments is turned off, and hiding them leaves the sidebar and a half-written reply alone;
// - with pins hidden, a thread opens in the sidebar and the canvas goes to its story; C brings pins back;
// - typing a capital C in a reply is typing;
// - the agent's icon keeps clear of pins and the open thread, and screen readers hear what it is doing;
// - with COLAB_GUIDANCE=1 (and a build), a tour runs with pins on their own and is refused while they are hidden.
// Run with `pnpm check:browser pins-visible`.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';

import { SB, COLLECTION_ID, COLLECTION_URL, check, done, launch, waitForCollection } from './collection-lib.mjs';
import { commentMode, waitForFramesReady, writeCommentCollection } from './comments-lib.mjs';

const HOT = 'checks-comment-targets--hot-label';
const BUTTON = 'example-button--primary';
const { title, importPath } = (await (await fetch(`${SB}/index.json`)).json()).entries[HOT];
const thread = (id, anchor) => ({
  id,
  author: 'user',
  body: `About ${id}`,
  status: 'open',
  anchor,
  createdAt: '2026-12-01T09:00:00.000Z',
  replies: [],
});
const target = {
  storyId: HOT,
  title,
  importPath,
  selector: 'button',
  html: '<button>Save draft</button>',
  text: 'Save draft',
  role: 'button',
  name: 'Save draft',
};
await writeCommentCollection({
  view: 'canvas',
  items: [
    { id: 'hot', storyId: HOT, position: { x: 0, y: 0 } },
    { id: 'button', storyId: BUTTON, position: { x: 700, y: 0 } },
  ],
  threads: [
    thread('element', { type: 'element', itemId: 'hot', target }),
    thread('story', { type: 'story', itemId: 'button', storyId: BUTTON, x: 160, y: 20 }),
  ],
});

const { browser, page, errors } = await launch({ dpr: 1, width: 1400, height: 900 });
page.setDefaultTimeout(8000);
const preview = page.frameLocator('#storybook-preview-iframe');
const sidebar = preview.locator('[data-colab-thread-sidebar]');
const canvas = preview.locator('[data-colab-canvas]');
const pins = preview.locator('[data-colab-pin]');
const pin = (id) => preview.locator(`[data-colab-pin="${id}"]`);
const card = (id) => preview.locator(`[data-colab-discussion="${id}"]`);
const comments = preview.locator('[data-colab-comments-toggle]');
const said = preview.locator('[data-colab-announcer]');
const story = preview.locator('[data-colab-item="hot"]').frameLocator('iframe[data-story-frame-iframe]');
const presses = () =>
  story
    .locator('button')
    .first()
    .evaluate((el) => el.ownerDocument.defaultView.presses ?? 0);
async function until(read, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await read()) return true;
    await page.waitForTimeout(50);
  }
  return false;
}

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 2);
  await waitForFramesReady(page);
  await story
    .locator('button')
    .first()
    .evaluate((el) => {
      const win = el.ownerDocument.defaultView;
      win.presses = 0;
      el.ownerDocument.addEventListener('click', () => win.presses++, true);
    });

  // ---- Shown on their own --------------------------------------------------------------------------------
  await canvas.focus();
  check('a fresh page shows no pins', (await pins.count()) === 0);
  await page.keyboard.press('Shift+C');
  check('Shift+C shows them', await until(async () => (await pins.count()) === 2));
  check('and says so', (await said.textContent()) === 'Pins shown');
  check('without the sidebar or comment mode', !(await commentMode(page)) && (await sidebar.count()) === 0);
  await story.locator('button').last().click();
  check(
    'the story gets the press',
    (await presses()) === 1 && (await preview.locator('[data-colab-draft]').count()) === 0,
  );

  // Focus is in the story now.
  await page.keyboard.press('Shift+C');
  check('Shift+C hides them from inside the story', await until(async () => (await pins.count()) === 0));
  await page.keyboard.press('Shift+C');
  check('and shows them again', await until(async () => (await pins.count()) === 2));

  await pin('element').click();
  await card('element').waitFor();
  check('a pin on the live story opens its thread', (await presses()) === 1 && !(await commentMode(page)));
  check('with the sidebar beside it', await sidebar.isVisible());
  const reply = card('element').locator('[data-colab-composer="pin-reply"]');
  await reply.click();
  await page.keyboard.press('Shift+C');
  check('a capital C in a reply is typed', (await reply.inputValue()) === 'C' && (await pins.count()) === 2);

  // ---- Hidden --------------------------------------------------------------------------------------------
  await canvas.focus();
  await page.keyboard.press('Shift+C');
  check(
    'hiding pins takes the discussion with them',
    await until(async () => (await pins.count()) + (await card('element').count()) === 0),
  );
  check(
    'and leaves the thread, with its reply, open in the sidebar',
    (await sidebar.locator('[data-colab-composer="reply"]').inputValue()) === 'C',
  );
  const view = () => preview.locator('[data-view=canvas]').evaluate((el) => el.style.transform);
  const before = await view();
  await sidebar.locator('[data-colab-thread-row="story"]').click();
  check('another opens there, and the canvas goes to its story', await until(async () => (await view()) !== before));
  check('with pins still hidden', (await pins.count()) === 0);
  await canvas.focus();
  await page.keyboard.press('Shift+C');
  check('its pin comes back open', await until(() => card('story').isVisible()));

  // ---- With comment mode ---------------------------------------------------------------------------------
  await canvas.focus();
  await page.keyboard.press('Shift+C');
  await comments.click();
  check(
    'Comments brings hidden pins back',
    (await commentMode(page)) && (await until(async () => (await pins.count()) === 2)),
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('and they go with it', await until(async () => !(await commentMode(page)) && (await pins.count()) === 0));
  await canvas.focus();
  await page.keyboard.press('Shift+C');
  await page.keyboard.press('c');
  check('C turns comment mode on over them', await until(() => commentMode(page)));
  await page.keyboard.press('c');
  check('and off, and they stay', (await until(async () => !(await commentMode(page)))) && (await pins.count()) === 2);

  // ---- The agent's icon ----------------------------------------------------------------------------------
  const present = async (args) => {
    const response = await fetch(`${SB}/colab/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'show_presence', arguments: { storyIds: [HOT], ...args } },
      }),
    });
    const { result } = await response.json();
    if (result.isError) throw new Error(result.content[0].text);
  };
  const activity = preview.locator('[data-colab-agent-announcer]');
  const badge = preview.locator('[data-colab-agent-presence]');
  /** Whether the badge (the icon alone, when it is compact) covers a pin or an open thread. */
  const covers = () =>
    badge.evaluate((el) => {
      const own = (el.hasAttribute('data-compact') ? el.firstElementChild : el).getBoundingClientRect();
      return [...el.ownerDocument.querySelectorAll('[data-colab-pin], [data-colab-popover]:not([data-hidden])')].some(
        (other) => {
          const r = other.getBoundingClientRect();
          return own.left < r.right && own.right > r.left && own.top < r.bottom && own.bottom > r.top;
        },
      );
    });
  await canvas.focus();
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(500);
  await present({ state: 'working', message: 'Renaming the button', selector: target.selector });
  await badge.waitFor();
  check(
    'the agent’s icon is on the element',
    await until(async () => (await badge.getAttribute('data-on')) === 'element'),
  );
  check('clear of its pin', await until(async () => !(await covers())), await badge.boundingBox());
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  check(
    'screen readers hear what it is doing',
    /^Agent working on .+: Renaming the button\.$/.test(await activity.textContent()),
    await activity.textContent(),
  );
  await pin('element').click();
  await card('element').waitFor();
  await page.waitForTimeout(500);
  check(
    'it moves clear of the thread as it opens',
    await until(async () => !(await covers())),
    await badge.boundingBox(),
  );
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-thread.png') });
  await present({ state: 'done' });
  check(
    'and hear that it is done',
    await until(async () => /^Agent done with .+\.$/.test(await activity.textContent())),
  );
  await canvas.focus();
  await page.keyboard.press('Escape');

  // ---- Tours ---------------------------------------------------------------------------------------------
  if (process.env.COLAB_GUIDANCE === '1' && existsSync('dist/guide.js')) {
    const tour = async () => {
      const args = ['dist/guide.js', new URL(SB).port, 'tour', COLLECTION_ID, 'show', 'element', 'element'];
      const { stdout } = await promisify(execFile)(process.execPath, args).catch((error) => error);
      return JSON.parse(stdout);
    };
    const shown = await tour();
    check('a tour runs with pins on their own, without comment mode', shown.ok && !(await commentMode(page)), shown);
    await canvas.focus();
    await page.keyboard.press('Shift+C');
    await until(async () => (await pins.count()) === 0);
    const hidden = await tour();
    check('and says pins are hidden when they are', hidden.error === 'pins hidden', hidden);
    check('and leaves them so', (await pins.count()) === 0);
  }
  check('no page errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
done();
