// Regenerates the README screenshots in assets/screenshots/ from the real addon in a real Storybook.
//
//   pnpm screenshots                    # starts its own Storybook, writes assets/screenshots/*.png
//   ONLY=hero,thread pnpm screenshots   # only some of them (comma-separated names)
//   SB=http://127.0.0.1:6247 node scripts/readme-screenshots.mjs   # against a running Storybook
//
// Without $SB it starts `storybook dev` with scripts/screenshot-storybook (the addon loaded from
// src/, only the example stories) on $PORT (default 6197), with collections in .sb-screenshots/collections,
// a git-ignored folder it empties before and deletes after the run. It never reads or writes
// .storybook/collections. Needs an installed Google Chrome ($CHROME to override its path).
//
// The scene is built the way a person and an agent would build it: the agent creates the collection
// over MCP (/colab/mcp), the user comments on the Header's Sign up button in comment mode, and the
// agent replies and asks a question of its own over MCP. Shots:
//   hero, hero-dark   the collection in the Grid view with the thread sidebar (light and dark theme)
//   commenting        comment mode in the Rows view: the new-thread box on the Sign up button
//   thread            the conversation open in the sidebar
//   columns           the Columns view, the Page story at the Small mobile viewport
//   collections-menu     the Collections menu in Storybook's toolbar
// Screenshots are taken at 1440×900, device scale factor 2, then scaled to 1600 px wide. Optimise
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
  const workDir = join(ROOT, '.sb-screenshots');
  const collectionDir = join(workDir, 'collections');
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(new Error(`Port ${PORT} is in use; set PORT to a free one`)));
    probe.listen(PORT, '127.0.0.1', () => probe.close(resolve));
  });
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(collectionDir, { recursive: true });
  console.log(`Starting Storybook on ${SB} (collections in .sb-screenshots/collections)…`);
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
async function scale(page, png) {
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
    { base64: png.toString('base64'), width: OUTPUT_WIDTH },
  );
  return Buffer.from(data, 'base64');
}

const shots = [];
async function shot(page, name, clip) {
  if (ONLY && !ONLY.includes(name)) return;
  await wait(400);
  const path = join(OUT, `${name}.png`);
  const png = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  writeFileSync(path, await scale(page, png));
  shots.push(path);
  console.log(`  ${name}.png`);
}

// ---------------------------------------------------------------------------------------------
// The scene

mkdirSync(OUT, { recursive: true });
let { browser, page, preview } = await launch('light');
try {
  // Storybook's manager must be up (it reports the viewport list and serves the index).
  await page.goto(`${SB}/?path=/story/${BUTTON}`);
  await page.waitForSelector('button[aria-label="Collections"]', { timeout: 60_000 });

  // 1. The agent builds the collection.
  const { collections } = await mcp('list_collections', {});
  if (collections.some((collection) => collection.collectionId === COLLECTION_ID || collection.id === COLLECTION_ID)) {
    throw new Error(`A collection "${COLLECTION_ID}" already exists in this Storybook; use a fresh collection folder`);
  }
  const created = await mcp('create_collection', {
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
  const itemOf = (storyId) => created.stories.find((story) => story.storyId === storyId).itemId;
  await openCollection(page, 3);

  // 2. The user comments on the Header's Sign up button.
  await preview.locator('[data-colab-comment-mode-toggle]').click();
  await preview.locator('[data-colab-collection][data-colab-comment-mode]').waitFor();
  await wait(300);
  const signUp = await elementRect(page, HEADER, 'button.storybook-button--primary');
  const at = { x: signUp.x + signUp.width / 2, y: signUp.y + signUp.height / 2 };
  await page.mouse.move(at.x - 40, at.y + 30);
  await page.mouse.move(at.x, at.y, { steps: 8 });
  await preview.locator('[data-colab-hover]').waitFor();
  await page.mouse.click(at.x, at.y);
  const composer = preview.locator('[data-colab-composer="thread"]');
  await composer.waitFor();
  await composer.pressSequentially('Brand purple here?', { delay: 5 });
  await shot(page, 'commenting');
  await preview.locator('[data-colab-submit="thread"]').click();
  await preview.locator('[data-colab-draft]').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');

  // 3. The agent answers, and asks a question of its own on the Button story.
  const { threads } = await mcp('list_threads', { collectionId: COLLECTION_ID, waitingOn: 'agent' });
  const userThread = threads[0];
  await mcp('reply_to_thread', {
    collectionId: COLLECTION_ID,
    threadId: userThread.threadId,
    body: 'Header.tsx renders Sign up as the primary Button, so its colour comes from .storybook-button--primary in button.css. I added a brand variant to Button and used it in Header.tsx; the other primary buttons keep their blue.',
  });
  await mcp('start_thread', {
    collectionId: COLLECTION_ID,
    body: 'There is no disabled story for Button yet. Shall I add one?',
    anchor: { type: 'story', itemId: itemOf(BUTTON) },
  });
  await preview.locator('[data-colab-pin]').nth(1).waitFor();

  // 4. The hero: the Grid view with the thread list.
  await mcp('update_collection', { collectionId: COLLECTION_ID, view: 'grid' });
  await openCollection(page, 3);
  await moveMouseAway(page);
  await wait(1500);
  await shot(page, 'hero');

  // 5. The conversation, open in the sidebar.
  await preview.locator(`[data-colab-thread-row="${userThread.threadId}"]`).click();
  await preview.locator('[data-colab-composer="reply"]').waitFor();
  await moveMouseAway(page);
  await wait(1500);
  await shot(page, 'thread');
  await page.keyboard.press('Escape');

  // 6. Columns, with the Page story at a phone viewport.
  await mcp('set_story_viewport', { collectionId: COLLECTION_ID, itemId: itemOf(PAGE), viewport: 'mobile1' });
  await mcp('update_collection', { collectionId: COLLECTION_ID, view: 'columns' });
  await openCollection(page, 3);
  // Without the sidebar, so all three columns fit.
  await preview.locator('[data-colab-threads-toggle]').click();
  await preview.locator('[data-colab-thread-sidebar]').waitFor({ state: 'detached' });
  await moveMouseAway(page);
  await wait(800);
  await shot(page, 'columns');

  // 7. The Collections menu.
  await page.locator('button[aria-label="Collections"]').click();
  await page.getByText('New collection…', { exact: true }).waitFor();
  await shot(page, 'collections-menu', { x: 0, y: 0, width: 800, height: 500 });
  await page.keyboard.press('Escape');
  await browser.close();

  // 8. The hero in the dark theme.
  await mcp('update_collection', { collectionId: COLLECTION_ID, view: 'grid' });
  ({ browser, page, preview } = await launch('dark'));
  await openCollection(page, 3);
  await moveMouseAway(page);
  await wait(3000);
  await shot(page, 'hero-dark');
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
