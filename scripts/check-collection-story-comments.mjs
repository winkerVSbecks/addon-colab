// The Comments panel on a story page (src/manager/CommentsPanel.tsx, story-threads.ts), with a second
// tab on the collection's canvas:
// - the tab shows the number of open threads, and the panel lists the story's threads only;
// - a reply, a resolve and a reopen made in the panel reach the open canvas, and ones made on the
//   canvas reach the panel, each within 2 seconds and without a reload;
// - a change to the collection file on disk (an agent, git) reaches the panel within 2 seconds;
// - "Open in collection" lands on the selected thread, on a first visit and on a page kept alive;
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

// --- Pages with nothing to list --------------------------------------------------------------------------
await page.goto(`${SB}/?path=/story/example-button--large`);
await panel.locator('[data-colab-comments-empty="no-collection"]').waitFor();
check('a story in no collection: no count', (await count.count()) === 0);
await page.goto(`${SB}/?path=/docs/example-button--docs`);
await page.waitForTimeout(1000);
check('a docs page has no Comments panel', (await panel.count()) === 0);
check('no page errors', errors.length === 0, errors);
await browser.close();

// --- Dark ---------------------------------------------------------------------------------------------------
const dark = await launch({ dpr: 2, width: 1400, height: 900, colorScheme: 'dark' });
await dark.page.goto(`${SB}/?path=/story/${STORY}`);
await dark.page.getByRole('tab', { name: /^Comments/ }).click();
await dark.page.locator(`[data-colab-thread-row="${LOG_OUT.id}"]`).click();
await dark.page.getByText('From the canvas').waitFor();
await dark.page.screenshot({ path: `${OUT}/story-comments-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
