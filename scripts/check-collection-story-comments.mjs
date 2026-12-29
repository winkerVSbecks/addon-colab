// The Comments panel on a story page (src/manager/CommentsPanel.tsx, story-threads.ts), with a second
// tab on the collection's canvas:
// - the tab shows the number of open threads, and the panel lists the story's threads only;
// - a reply, a resolve and a reopen made in the panel reach the open canvas, and ones made on the
//   canvas reach the panel, each within 2 seconds and without a reload;
// - a change to the collection file on disk (an agent, git) reaches the panel within 2 seconds;
// - "Open in collection" lands on the selected thread, on a first visit and on a page kept alive;
// - switching stories never shows one story's threads or count under another, in 36 switches and with the
//   preview held back while it loads;
// - a story in no collection says where a comment would go; docs and collection pages have no panel.
// Writes screenshots of the panel to $OUT. Run with `pnpm check:browser story-comments`.
import { writeFileSync } from 'node:fs';

import {
  check,
  COLLECTION_FILE,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  SB,
  waitForCollection,
} from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const STORY = 'example-header--logged-in';
const at = (minute) => new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString();
const thread = (id, anchor, minute, more = {}) => ({
  id,
  author: 'user',
  body: `Thread ${id}`,
  status: 'open',
  anchor,
  createdAt: at(minute),
  replies: [],
  ...more,
});
const LOG_OUT = thread(
  'thread-logout',
  {
    type: 'element',
    itemId: 'item-header',
    target: {
      storyId: STORY,
      title: 'Example/Header',
      importPath: './src/stories/Header.stories.ts',
      selector: 'button',
      html: '<button type="button" class="storybook-button">Log out</button>',
      text: 'Log out',
      role: 'button',
      name: 'Log out',
    },
  },
  1,
);
const WHOLE = thread('thread-whole', { type: 'story', itemId: 'item-header', storyId: STORY }, 2);
const OTHER = thread('thread-other', { type: 'story', itemId: 'item-button', storyId: 'example-button--primary' }, 3);

await writeCommentCollection({
  items: [
    { id: 'item-button', storyId: 'example-button--primary', position: { x: 0, y: 0 } },
    { id: 'item-header', storyId: STORY, position: { x: 4000, y: 3000 } },
  ],
  threads: [LOG_OUT, WHOLE, OTHER],
});

const { browser, context, page, errors } = await launch({ dpr: 2, width: 1400, height: 900 });
const tab = page.getByRole('tab', { name: /^Comments/ });
const panel = page.locator('[data-colab-comments-panel]');
const count = page.locator('[data-colab-comments-count]');
const row = (scope, id) => scope.locator(`[data-colab-thread-row="${id}"]`);
const card = (scope, id) => scope.locator(`li[data-thread-id="${id}"]`);
/** Whether `locator` shows up within 2 s of now; the limit for a change to reach the other page. */
const soon = async (name, locator) => {
  const started = Date.now();
  const ok = await locator.waitFor({ timeout: 2000 }).then(
    () => true,
    () => false,
  );
  check(`${name} (${Date.now() - started} ms)`, ok);
};

await page.goto(`${SB}/?path=/story/${STORY}`);
await tab.click();
await row(panel, LOG_OUT.id).waitFor();
check('the tab counts the open threads', (await count.getAttribute('data-colab-comments-count')) === '2');
check('only this story’s threads are listed', (await panel.locator('[data-colab-thread-row]').count()) === 2);

// --- The canvas in another tab, live --------------------------------------------------------------
const canvasPage = await context.newPage();
await canvasPage.goto(COLLECTION_URL);
await waitForCollection(canvasPage, 2);
const canvas = canvasPage.frameLocator('#storybook-preview-iframe');
await canvas.locator('[data-colab-comments-toggle]').click();
await row(canvas, LOG_OUT.id).click();
const list = canvas.locator('[data-colab-thread-list]');

await row(panel, LOG_OUT.id).click();
await panel.locator('[data-colab-composer="reply"]').fill('From the story page');
await panel.locator('[data-colab-composer="reply"]').press('Enter');
await soon('a reply in the panel is on the canvas', list.getByText('From the story page'));
check('and is in the file once', readCollection().threads[0].replies.length === 1, readCollection().threads[0].replies);

await list.locator('[data-colab-composer="reply"]').fill('From the canvas');
await list.locator('[data-colab-composer="reply"]').press('Enter');
await soon('a reply on the canvas is in the panel', panel.getByText('From the canvas'));
await page.screenshot({ path: `${OUT}/story-comments-light.png` });

// The Send button, in the panel, the canvas's list and the pin's card: focus stays with the conversation.
for (const [name, scope, composer] of [
  ['panel', panel, 'reply'],
  ['canvas list', canvas, 'reply'],
  ['pin card', canvas, 'pin-reply'],
]) {
  const box = scope.locator(`[data-colab-composer="${composer}"]`);
  await box.fill(`Sent with the button: ${name}`);
  await scope.locator(`[data-colab-submit="${composer}"]`).click();
  await soon(`${name}: a reply sent with the button is in the panel`, panel.getByText(`Sent with the button: ${name}`));
  await scope.locator(`[data-colab-composer="${composer}"]:not([readonly])`).waitFor();
  const focusTarget =
    composer === 'pin-reply' ? scope.getByRole('region', { name: 'Messages' }) : row(scope, LOG_OUT.id);
  check(`${name}: the successful send clears the reply box`, (await box.inputValue()) === '');
  check(
    `${name}: focus returns to the conversation`,
    await focusTarget.evaluate((el) => el.ownerDocument.activeElement === el),
  );
}

await card(panel, LOG_OUT.id).locator('[data-colab-thread-status-toggle="resolve"]').click();
await soon('resolving in the panel lowers the count', page.locator('[data-colab-comments-count="1"]'));
await canvas.locator('[data-colab-thread-filter="resolved"]').click();
await soon(
  'and shows as resolved on the canvas',
  canvas.locator(`[data-colab-thread-row="${LOG_OUT.id}"][data-status="resolved"]`),
);
await card(canvas, LOG_OUT.id).hover();
await card(canvas, LOG_OUT.id).locator('[data-colab-thread-status-toggle="reopen"]').click();
await soon('reopening on the canvas raises the count', page.locator('[data-colab-comments-count="2"]'));
await canvasPage.close();

const edited = readCollection();
edited.threads.push(thread('thread-agent', WHOLE.anchor, 5, { author: 'agent', body: 'Written to the file' }));
writeFileSync(COLLECTION_FILE, JSON.stringify(edited, null, 2) + '\n');
await soon('a thread written to the file is in the panel', row(panel, 'thread-agent'));

// --- Open in collection: first visit, then the page kept alive ------------------------------------------
const preview = page.frameLocator('#storybook-preview-iframe');
const landsOn = async (name, id) => {
  if ((await row(panel, id).getAttribute('aria-expanded')) !== 'true') await row(panel, id).click();
  await panel.locator('[data-colab-open-collection="collection"]').click();
  const opened = preview.locator(`[data-colab-thread-sidebar] [data-colab-thread-row="${id}"][aria-expanded="true"]`);
  const ok = await opened.waitFor({ timeout: 20000 }).then(
    () => true,
    () => false,
  );
  check(`${name}: the thread is open on the canvas`, ok);
};
const storyInView = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const story = doc.querySelector('[data-colab-item="item-header"]').getBoundingClientRect();
    const area = doc.querySelector('[data-colab-canvas]').getBoundingClientRect();
    return story.left < area.right && story.right > area.left && story.top < area.bottom && story.bottom > area.top;
  });
await landsOn('first visit', LOG_OUT.id);
await preview.locator(`[data-colab-pin="${LOG_OUT.id}"][data-colab-pin-focused]`).waitFor({ timeout: 20000 });
check('first visit: its story is in view', await storyInView());
check('a collection page has no Comments panel', (await panel.count()) === 0);

await page.goBack();
await row(panel, WHOLE.id).waitFor();
await landsOn('kept page', WHOLE.id);
await page.waitForTimeout(800);
check('kept page: its story is in view', await storyInView());

// --- Switching stories: never the previous story's threads -------------------------------------------------
// The sidebar's selected row is the manager's own selection. Every DOM change and every frame, compare
// the panel and the count with it.
const THREADS = { [STORY]: [LOG_OUT.id, WHOLE.id, 'thread-agent'], 'example-button--primary': [OTHER.id] };
const selectedRow = (id) => page.locator(`[data-item-id="${id}"][data-selected="true"]`);
await page.goto(`${SB}/?path=/story/${STORY}`);
await row(panel, LOG_OUT.id).waitFor();
// Open both components in the sidebar, so each switch is one press on a story.
await page.locator('[data-item-id="example-button"]').click();
await page.locator('[data-item-id="example-button--primary"]').click();
await row(panel, OTHER.id).waitFor();
await page.locator(`[data-item-id="${STORY}"]`).click();
await row(panel, LOG_OUT.id).waitFor();
await page.evaluate((threads) => {
  const watch = { samples: 0, stale: [] };
  const sample = () => {
    const story = document.querySelector('[data-item-id][data-selected="true"]')?.getAttribute('data-item-id');
    if (!threads[story]) return;
    const rows = [...document.querySelectorAll('[data-colab-comments-panel] [data-colab-thread-row]')].map((el) =>
      el.getAttribute('data-colab-thread-row'),
    );
    const count = document.querySelector('[data-colab-comments-count]')?.getAttribute('data-colab-comments-count');
    watch.samples++;
    if (rows.some((id) => !threads[story].includes(id)) || (count && Number(count) !== threads[story].length))
      watch.stale.push({ story, rows, count, at: Math.round(performance.now()) });
  };
  new MutationObserver(sample).observe(document.body, { subtree: true, childList: true, attributes: true });
  const frame = () => {
    sample();
    requestAnimationFrame(frame);
  };
  frame();
  window.__staleThreads = watch;
}, THREADS);
const takeSamples = () =>
  page.evaluate(() => {
    const { samples, stale } = window.__staleThreads;
    Object.assign(window.__staleThreads, { samples: 0, stale: [] });
    return { samples, stale };
  });
const SWITCHES = 36;
let staleSwitches = 0;
let samples = 0;
for (let i = 0; i < SWITCHES; i++) {
  const id = i % 2 ? STORY : 'example-button--primary';
  await page.locator(`[data-item-id="${id}"]`).click();
  await selectedRow(id).waitFor();
  await row(panel, THREADS[id][0]).waitFor();
  // Some switches while the preview is still rendering, some after.
  await page.waitForTimeout((i % 3) * 100);
  const taken = await takeSamples();
  samples += taken.samples;
  if (taken.stale.length) staleSwitches++;
}
check(
  `no switch shows the previous story’s threads (${staleSwitches} of ${SWITCHES} did, ${samples} samples)`,
  staleSwitches === 0 && samples > SWITCHES,
);

// The preview reloads and none of its scripts arrive until they are let through.
let letThrough;
const held = new Promise((resolve) => (letThrough = resolve));
let heldScripts = 0;
const isPreviewScript = (request) =>
  request.resourceType() === 'script' && request.frame().url().includes('/iframe.html');
await page.route('**/*', async (route) => {
  if (isPreviewScript(route.request())) {
    heldScripts++;
    await held;
  }
  await route.continue();
});
await page.evaluate(() => document.querySelector('#storybook-preview-iframe').contentWindow.location.reload());
await page.waitForTimeout(500);
await takeSamples();
await page.locator('[data-item-id="example-button--primary"]').click();
await selectedRow('example-button--primary').waitFor();
await soon('with the preview held back, the new story’s threads are listed', row(panel, OTHER.id));
await page.waitForTimeout(1200);
const whileHeld = await takeSamples();
check(
  `with the preview held back, no old threads (${whileHeld.samples} samples, ${heldScripts} scripts held)`,
  heldScripts > 0 && whileHeld.samples > 0 && whileHeld.stale.length === 0,
  whileHeld.stale.slice(0, 2),
);
letThrough();
await page
  .frameLocator('#storybook-preview-iframe')
  .getByRole('button', { name: 'Button' })
  .waitFor({ timeout: 30000 });
const afterHeld = await takeSamples();
check('nor when the preview catches up', afterHeld.stale.length === 0, afterHeld.stale.slice(0, 2));
await page.unroute('**/*');

// --- Pages with nothing to list --------------------------------------------------------------------------
await page.goto(`${SB}/?path=/story/example-button--large`);
await panel.locator('[data-colab-comments-empty="no-collection"]').waitFor();
check('a story in no collection: no count', (await count.count()) === 0);
await page.goto(`${SB}/?path=/docs/example-button--docs`);
await page.waitForTimeout(1000);
check('a docs page has no Comments panel', (await panel.count()) === 0);
// Storybook's React renderer draws the collection page inside an async act(), which sets
// IS_REACT_ACT_ENVIRONMENT for the whole document. An answer from the server or the manager that arrives
// meanwhile makes React warn "not wrapped in act(...)". CoLab never sets that flag; see comments-reload.
const pageErrors = errors.list().filter((text) => !text.includes('not wrapped in act('));
check('no page errors', pageErrors.length === 0, pageErrors);
await browser.close();

// --- Dark ---------------------------------------------------------------------------------------------------
const dark = await launch({ dpr: 2, width: 1400, height: 900, colorScheme: 'dark' });
await dark.page.goto(`${SB}/?path=/story/${STORY}`);
await dark.page.getByRole('tab', { name: /^Comments/ }).click();
await dark.page.locator(`[data-colab-thread-row="${LOG_OUT.id}"]`).click();
await dark.page.getByText('Sent with the button: pin card').waitFor();
await dark.page.screenshot({ path: `${OUT}/story-comments-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
