// Regenerates the README screenshots in assets/screenshots/ from the real addon in a real Storybook.
//
//   pnpm screenshots                    # starts its own Storybook, writes assets/screenshots/*.png
//   ONLY=hero,thread pnpm screenshots   # only some of them (comma-separated names)
//   SB=http://127.0.0.1:6247 node scripts/readme-screenshots.mjs   # against a running Storybook
//
// Without $SB it starts `storybook dev` with scripts/screenshot-storybook (the addon loaded from
// src/, only the example stories) on $PORT (default 6197), with collections in .sb-screenshots/collections
// ($WORK_DIR/collections when $WORK_DIR is set), a folder it empties before and deletes after the run. It never reads or writes
// .storybook/collections. Needs an installed Google Chrome ($CHROME to override its path).
//
// The scene is built the way a person and an agent would build it: the agent creates the collection
// over MCP (/colab/mcp), the user comments on the Header's Sign up button in comment mode, and the
// agent replies and asks a question of its own over MCP. Then every shot is taken twice, in
// Storybook's light theme (<name>.png) and its dark theme (<name>-dark.png):
//   hero              the stories placed on the canvas, with Comments on and the thread sidebar
//   threads           the thread sidebar's list, close up
//   thread            a conversation open in the sidebar, its story fitted in view and its pin focused
//   commenting        comment mode: the new-thread box on the Page story's heading
//   arrange-menu      the Arrange menu, open
//   viewport-menu     a story's viewport menu, open, with Apply to all stories
//   collection-menu   the collection menu, opened from the collection's name
//   canvas            the Button story dragged by its title bar, snapping to the Header story's left edge
//   sidebar           Storybook's sidebar, close up: the collection icons and the open-thread count
// Screenshots are taken at 1440×900, device scale factor 2, then scaled to 1600 px wide (close-ups
// keep their 2x pixels). Optimise
// them afterwards, for example with `npx -y pngquant-bin` and `npx -y oxipng` (see the README's
// Development section).
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = process.env.OUT ?? join(ROOT, 'assets/screenshots');
const ONLY = process.env.ONLY?.split(',');
const VIEWPORT = { width: 1440, height: 900 };
const OUTPUT_WIDTH = 1600;
const COLLECTION_ID = 'design-review';
const HEADER = 'example-header--logged-out';
const BUTTON = 'example-button--primary';
const PAGE = 'example-page--logged-in';

// ---------------------------------------------------------------------------------------------
// Storybook

let SB = process.env.SB;
let stopServer = () => {};
if (!SB) {
  const PORT = Number(process.env.PORT ?? 6197);
  SB = `http://127.0.0.1:${PORT}`;
  const workDir = process.env.WORK_DIR ?? join(ROOT, '.sb-screenshots');
  const collectionDir = join(workDir, 'collections');
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(new Error(`Port ${PORT} is in use; set PORT to a free one`)));
    probe.listen(PORT, '127.0.0.1', () => probe.close(resolve));
  });
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(collectionDir, { recursive: true });
  console.log(`Starting Storybook on ${SB} (collections in ${collectionDir})…`);
  const server = spawn(
    join(ROOT, 'node_modules/.bin/storybook'),
    ['dev', '-p', String(PORT), '--host', '127.0.0.1', '-c', 'scripts/screenshot-storybook', '--ci', '--quiet'],
    {
      cwd: ROOT,
      detached: true,
      env: { ...process.env, COLAB_CHECK_COLLECTION_DIR: collectionDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let log = '';
  server.stdout.on('data', (chunk) => (log += chunk));
  server.stderr.on('data', (chunk) => (log += chunk));
  let stopped = false;
  stopServer = () => {
    if (stopped) return;
    stopped = true;
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // already gone
    }
    rmSync(workDir, { recursive: true, force: true });
  };
  process.on('exit', stopServer);
  for (const [signal, number] of [
    ['SIGINT', 2],
    ['SIGTERM', 15],
    ['SIGHUP', 1],
  ])
    process.on(signal, () => process.exit(128 + number));
  const deadline = Date.now() + 180_000;
  for (;;) {
    if (server.exitCode !== null) throw new Error(`Storybook exited early:\n${log}`);
    try {
      if ((await fetch(`${SB}/index.json`)).ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`Storybook did not start within 3 minutes:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const COLLECTION_URL = `${SB}/?path=/story/colab-collection-${COLLECTION_ID}--collection`;

async function launch(colorScheme) {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.warn('page error:', error.message));
  return { browser, page, preview: page.frameLocator('#storybook-preview-iframe') };
}

/** Calls a tool on the addon's MCP endpoint, as a coding agent would. */
async function mcp(name, args) {
  const response = await fetch(`${SB}/colab/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await response.json();
  if (body.error || body.result?.isError) throw new Error(`${name}: ${JSON.stringify(body.error ?? body.result)}`);
  const text = body.result.content.map((part) => part.text ?? '').join('\n');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Opens the collection and waits until every story on it has rendered, then for fonts and paint. */
async function openCollection(page, count) {
  await page.goto(COLLECTION_URL);
  await page.waitForFunction(
    (n) => {
      const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
      if (!doc?.querySelector('[data-colab-collection]')) return false;
      const frames = [...doc.querySelectorAll('[data-colab-item] [data-story-frame]')];
      return frames.length === n && frames.every((frame) => frame.getAttribute('data-story-frame-status') === 'ready');
    },
    count,
    { timeout: 60_000, polling: 100 },
  );
  await page.evaluate(() => document.fonts.ready);
  await wait(800);
}

/** Page rectangle of an element inside a story, from the nested iframes' own rects. */
function elementRect(page, storyId, selector) {
  return page.evaluate(
    ({ storyId, selector }) => {
      const outer = document.querySelector('#storybook-preview-iframe');
      const o = outer.getBoundingClientRect();
      const doc = outer.contentDocument;
      const iframe = doc.querySelector(`[data-colab-item-story="${storyId}"] iframe[data-story-frame-iframe]`);
      const i = iframe.getBoundingClientRect();
      const scale = i.width / iframe.offsetWidth;
      const r = iframe.contentDocument.querySelector(selector).getBoundingClientRect();
      return {
        x: o.left + i.left + r.left * scale,
        y: o.top + i.top + r.top * scale,
        width: r.width * scale,
        height: r.height * scale,
      };
    },
    { storyId, selector },
  );
}

async function moveMouseAway(page) {
  await page.mouse.move(VIEWPORT.width - 4, VIEWPORT.height - 4);
}

/** Scales a screenshot to OUTPUT_WIDTH in the browser (high-quality resampling), returns PNG bytes. */
async function scale(page, png, width) {
  const data = await page.evaluate(
    async ({ base64, width }) => {
      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
      const source = await createImageBitmap(blob);
      const height = Math.round((source.height * width) / source.width);
      const bitmap = await createImageBitmap(source, {
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: 'high',
      });
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const out = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await out.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    },
    { base64: png.toString('base64'), width },
  );
  return Buffer.from(data, 'base64');
}

const shots = [];
let theme = 'light';
const wanted = (name) => !ONLY || ONLY.includes(name);
async function shot(page, name, clip) {
  if (!wanted(name)) return;
  await wait(400);
  const path = join(OUT, `${name}${theme === 'dark' ? '-dark' : ''}.png`);
  const png = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  // Full-window shots are scaled to OUTPUT_WIDTH; a close-up keeps its 2x pixels (never scaled up).
  writeFileSync(path, await scale(page, png, Math.min(OUTPUT_WIDTH, (clip?.width ?? VIEWPORT.width) * 2)));
  shots.push(path);
  console.log(`  ${path.slice(OUT.length + 1)}`);
}

/** Page rectangle of an element in the collection page (the preview iframe); `index` picks one of several. */
function previewRect(page, selector, index = 0) {
  return page.evaluate(
    ({ selector, index }) => {
      const outer = document.querySelector('#storybook-preview-iframe');
      const o = outer.getBoundingClientRect();
      const r = [...outer.contentDocument.querySelectorAll(selector)].at(index).getBoundingClientRect();
      return { x: o.left + r.left, y: o.top + r.top, width: r.width, height: r.height };
    },
    { selector, index },
  );
}

/** An 800 × `height` clip (1600 px wide once scaled) centred on `rect` horizontally, kept on screen. */
function clipAround(rect, height) {
  const width = 800;
  const x = Math.round(Math.min(Math.max(0, rect.x + rect.width / 2 - width / 2), VIEWPORT.width - width));
  return { x, y: 0, width, height: Math.min(height, VIEWPORT.height) };
}

// ---------------------------------------------------------------------------------------------
// The scene

mkdirSync(OUT, { recursive: true });
let { browser, page, preview } = await launch('light');
let created;
let userThread;
const itemOf = (storyId) => created.stories.find((story) => story.storyId === storyId).itemId;
try {
  // Storybook's manager must be up (it reports the viewport list and serves the index).
  await page.goto(`${SB}/?path=/story/${BUTTON}`);
  await page.waitForSelector('button[aria-label="Collections"]', { timeout: 60_000 });

  // 1. The agent builds the collection.
  const { collections } = await mcp('list_collections', {});
  if (collections.some((collection) => collection.collectionId === COLLECTION_ID || collection.id === COLLECTION_ID)) {
    throw new Error(`A collection "${COLLECTION_ID}" already exists in this Storybook; use a fresh collection folder`);
  }
  created = await mcp('create_collection', {
    name: 'Design review',
    id: COLLECTION_ID,
    description: 'Header and button polish before the 0.2 release.',
    view: 'rows',
    stories: [
      { storyId: HEADER, note: 'Check the Sign up button against the brand colours.' },
      BUTTON,
      { storyId: PAGE, note: 'Logged-in page: does the header still fit?' },
    ],
  });
  await openCollection(page, 3);

  // 2. The user comments on the Header's Sign up button.
  await preview.locator('[data-colab-comments-toggle]').click();
  await preview.locator('[data-colab-collection][data-colab-comment-mode]').waitFor();
  await wait(300);
  const signUp = await elementRect(page, HEADER, 'button.storybook-button--primary');
  await page.mouse.click(signUp.x + signUp.width / 2, signUp.y + signUp.height / 2);
  const composer = preview.locator('[data-colab-composer="thread"]');
  await composer.waitFor();
  await composer.pressSequentially('Brand purple here?', { delay: 5 });
  await preview.locator('[data-colab-submit="thread"]').click();
  await preview.locator('[data-colab-draft]').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');

  // 3. The agent answers, and asks a question of its own on the Button story.
  const { threads } = await mcp('list_threads', { collectionId: COLLECTION_ID, waitingOn: 'agent' });
  userThread = threads[0];
  await mcp('reply_to_thread', {
    collectionId: COLLECTION_ID,
    threadId: userThread.threadId,
    body: 'Header.tsx renders Sign up as the primary Button, so its colour comes from .storybook-button--primary in button.css. I added a brand variant to Button and used it in Header.tsx; the other primary buttons keep their blue.',
  });
  await mcp('start_thread', {
    collectionId: COLLECTION_ID,
    body: 'There is no disabled story for Button yet. Shall I add one?',
    // Pinned beside the button rather than on the story's corner, where it would cover the button.
    anchor: { type: 'story', itemId: itemOf(BUTTON), x: 160, y: 12 },
  });
  await preview.locator('[data-colab-pin]').nth(1).waitFor();

  for (const scheme of ['light', 'dark']) {
    theme = scheme;
    if (scheme === 'dark') {
      await browser.close();
      ({ browser, page, preview } = await launch('dark'));
    }
    console.log(`${scheme}:`);
    await shoot();
  }
} catch (error) {
  const path = join(process.env.TMPDIR ?? '/tmp', 'readme-screenshots-failure.png');
  await page.screenshot({ path }).catch(() => {});
  console.error(`Failed; the page at that moment: ${path}`);
  throw error;
} finally {
  await browser.close().catch(() => {});
  stopServer();
}
console.log(`Wrote ${shots.length} screenshot(s) to ${OUT}`);

/** Places the stories as the agent would: the Page story at a phone width beside the Header, the Button below it. */
async function place(button = { x: 0, y: 240 }) {
  await mcp('set_story_positions', {
    collectionId: COLLECTION_ID,
    positions: [
      { itemId: itemOf(HEADER), position: { x: 0, y: 0 } },
      { itemId: itemOf(BUTTON), position: button },
      { itemId: itemOf(PAGE), position: { x: 600, y: 0 } },
    ],
  });
}

/** Zooms the canvas to fit every story. */
async function fit(page, preview) {
  await preview.locator('[data-colab-zoom="fit"]').click();
  await moveMouseAway(page);
  await wait(1200);
}

/** Takes every shot in the current theme, starting from the same collection state. */
async function shoot() {
  // Storybook's sidebar with a story open, so the collection row is at rest: its icon and open-thread count.
  if (wanted('sidebar')) {
    await page.goto(`${SB}/?path=/story/${BUTTON}`);
    const parent = page.locator('[role="row"][data-item-id="collections"]');
    const row = page.locator(`[role="row"][data-item-id="colab-collection-${COLLECTION_ID}--collection"]`);
    await parent.waitFor({ timeout: 60_000 });
    if (!(await row.count())) await parent.click();
    await row.locator('[data-colab-thread-count]').waitFor({ timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    await moveMouseAway(page);
    const top = await parent.boundingBox();
    const bottom = await row.boundingBox();
    await shot(page, 'sidebar', {
      x: 0,
      y: Math.floor(top.y) - 12,
      width: Math.ceil(bottom.x * 2 + bottom.width),
      height: Math.ceil(bottom.y + bottom.height - top.y) + 24,
    });
  }

  await mcp('set_story_viewport', { collectionId: COLLECTION_ID, itemId: itemOf(PAGE), viewport: 'mobile1' });
  await place();

  // The hero: the stories on the canvas, with Comments on (the thread sidebar and comment mode).
  await openCollection(page, 3);
  await preview.locator('[data-colab-comments-toggle]').click();
  await preview.locator('[data-colab-thread-sidebar]').waitFor();
  await fit(page, preview);
  await shot(page, 'hero');

  // The thread list, close up.
  const sidebar = await previewRect(page, '[data-colab-thread-sidebar]');
  const lastRow = await previewRect(page, '[data-colab-thread-list] [data-colab-thread-row]', -1);
  await shot(page, 'threads', {
    x: Math.floor(sidebar.x) - 1,
    y: Math.floor(sidebar.y) - 1,
    width: VIEWPORT.width - Math.floor(sidebar.x) + 1,
    height: Math.round(lastRow.y + lastRow.height - sidebar.y) + 16,
  });

  // The conversation, open in the sidebar: its story is fitted in view and its pin focused.
  await preview.locator(`[data-colab-thread-row="${userThread.threadId}"]`).click();
  await preview.locator('[data-colab-composer="reply"]').waitFor();
  await preview.locator('[data-colab-pin-focused]').waitFor();
  await moveMouseAway(page);
  await wait(1500);
  await shot(page, 'thread');
  await page.keyboard.press('Escape');

  // Commenting: a new comment on the Page story's heading (cancelled afterwards).
  await fit(page, preview);
  const heading = await elementRect(page, PAGE, 'h2');
  const at = { x: heading.x + Math.min(120, heading.width / 3), y: heading.y + heading.height / 2 };
  await page.mouse.move(at.x - 40, at.y + 30);
  await page.mouse.move(at.x, at.y, { steps: 8 });
  await preview.locator('[data-colab-hover]').waitFor();
  await page.mouse.click(at.x, at.y);
  const composer = preview.locator('[data-colab-composer="thread"]');
  await composer.waitFor();
  await composer.pressSequentially('Shorter heading? It wraps on phones.', { delay: 5 });
  await shot(page, 'commenting');
  await preview.locator('[data-colab-cancel="thread"]').click();
  await preview.locator('[data-colab-draft]').waitFor({ state: 'detached' });
  await preview.locator('[data-colab-comments-toggle]').click();
  await preview.locator('[data-colab-collection][data-colab-comment-mode]').waitFor({ state: 'detached' });

  // The Arrange menu, open.
  await preview.locator('[data-colab-arrange-menu]').click();
  await preview.locator('[data-colab-arrange-panel]').waitFor();
  await moveMouseAway(page);
  const arrangements = await previewRect(page, '[data-colab-arrange-panel]');
  await shot(page, 'arrange-menu', clipAround(arrangements, Math.round(arrangements.y + arrangements.height + 48)));
  await page.keyboard.press('Escape');
  await preview.locator('[data-colab-arrange-panel]').waitFor({ state: 'detached' });

  // A story's viewport menu, open.
  await preview.locator('[data-colab-viewport-menu="item"]').first().click();
  await preview.locator('[data-colab-viewport-panel]').waitFor();
  await moveMouseAway(page);
  const panel = await previewRect(page, '[data-colab-viewport-panel]');
  await shot(page, 'viewport-menu', clipAround(panel, Math.round(panel.y + panel.height + 48)));
  await page.keyboard.press('Escape');
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });

  // The collection menu, opened from the collection's name.
  await preview.locator('[data-colab-collection-menu]').click();
  await preview.locator('[data-colab-collection-menu-panel]').waitFor();
  await moveMouseAway(page);
  const menu = await previewRect(page, '[data-colab-collection-menu-panel]');
  await shot(page, 'collection-menu', clipAround(menu, Math.round(menu.y + menu.height + 48)));
  await page.keyboard.press('Escape');
  await preview.locator('[data-colab-collection-menu-panel]').waitFor({ state: 'detached' });

  // Snapping: the Button story, placed a little to the right, dragged by its title bar until its left
  // edge snaps to the Header story's (the guide line shows). The drop saves its position; the next
  // theme's run places the stories again.
  await place({ x: 48, y: 260 });
  await openCollection(page, 3);
  await fit(page, preview);
  const facts = await page.evaluate(
    ({ button, header }) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      const position = (id) =>
        doc.querySelector(`[data-colab-item="${id}"]`).getAttribute('data-colab-position').split(',').map(Number);
      return {
        zoom: Number(doc.querySelector('[data-colab-zoom-level]').getAttribute('data-colab-zoom-level')),
        button: position(button),
        header: position(header),
      };
    },
    { button: itemOf(BUTTON), header: itemOf(HEADER) },
  );
  const title = await previewRect(page, `[data-colab-item="${itemOf(BUTTON)}"] [data-story-frame-title]`);
  const from = { x: title.x + 10, y: title.y + title.height / 2 };
  // 4 screen px right of the Header story's left edge, 40 px lower, so the drag ends inside the snap distance.
  const dx = (facts.header[0] - facts.button[0]) * facts.zoom + 4;
  const dy = 40 * facts.zoom;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await preview.locator('[data-colab-snap-guide]').first().waitFor();
  await wait(400);
  await shot(page, 'canvas');
  await page.mouse.up();
  await wait(800);
}
