// Checks image overviews (COLAB_OVERVIEW) end to end against its own Storybook, started from a
// temporary copy of the project with an overview provider (examples/overview.mjs). Not part of
// `pnpm check:browser`, which runs every check against one shared Storybook.
//
//   pnpm build && CHROME=/path/to/chromium pnpm verify:overview
// Only the temporary copy is edited. Never import a developer's collections.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const executablePath = process.env.CHROME;
assert(executablePath, 'Set CHROME to an installed Chromium executable');
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const { port } = probe.address();
const origin = 'http://127.0.0.1:' + port;
await new Promise((done) => probe.close(done));
const cwd = mkdtempSync(join(tmpdir(), 'colab-overview-'));
const file = (name) => join(cwd, name);
let browser, server;
try {
  for (const name of [
    'package.json',
    'tsconfig.json',
    'dist',
    'src/stories',
    'examples/overview.mjs',
    '.storybook/local-preset.ts',
    '.storybook/main.ts',
  ])
    cpSync(name, file(name), { recursive: true });
  symlinkSync(resolve('node_modules'), file('node_modules'), 'junction');
  mkdirSync(file('.storybook/collections'));
  // A short natural body makes a one-frame 160px placeholder easy to catch.
  appendFileSync(
    file('src/stories/button.css'),
    '\nbody.sb-show-main {padding:0!important} #storybook-root .storybook-button {display:block;height:40px;box-sizing:border-box}\n',
  );
  const frame = {
    storyId: 'example-button--primary',
    width: 400,
    height: 40,
    viewport: '400-100pct',
    revision: 'v1',
    dependencies: ['src/stories/button.css', 'src/stories/Button.tsx', 'src/stories/Button.stories.ts'],
    levels: [
      { zoom: 0.25, dx: 0, dy: 0 },
      { zoom: 0.5, dx: 0, dy: 0 },
    ],
  };
  const main = file('.storybook/main.ts');
  const local = "import.meta.resolve('./local-preset.ts')";
  const options =
    '{name:' +
    local +
    ',options:{overview:publicOverviews({agent:process.env.TEST_AGENT,executablePath:process.env.CHROME,frames:[' +
    JSON.stringify(frame) +
    ']})}}';
  const source = readFileSync(main, 'utf8');
  assert(source.includes(local));
  writeFileSync(main, "import {publicOverviews} from '../examples/overview.mjs'\n" + source.replace(local, options));
  const now = new Date().toISOString();
  for (const id of ['one', 'two', 'three']) {
    const items = [{ id: 'sample-' + id, storyId: frame.storyId, viewport: { width: 400 }, position: { x: 0, y: 0 } }];
    writeFileSync(
      file('.storybook/collections/' + id + '.json'),
      JSON.stringify({
        schemaVersion: 3,
        id,
        name: id,
        view: 'canvas',
        createdAt: now,
        updatedAt: now,
        items,
        threads: [],
      }),
    );
  }
  browser = await chromium.launch({
    executablePath,
    args: [
      '--disable-background-networking',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=127.0.0.1',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
  const agent = await page.evaluate(() => navigator.userAgent);
  server = spawn(
    resolve('node_modules/.bin/storybook'),
    ['dev', '--ci', '-p', String(port), '--host', '127.0.0.1', '--exact-port', '--disable-telemetry'],
    {
      cwd,
      env: {
        ...process.env,
        TEST_AGENT: agent,
        COLAB_OVERVIEW: '1',
        COLAB_PARK_LIVE: '1',
        COLAB_GUIDANCE: '0',
        STORYBOOK_DISABLE_TELEMETRY: '1',
      },
      stdio: 'inherit',
    },
  );
  for (let i = 0; i < 90; i++) {
    assert.equal(server.exitCode, null);
    if (
      await fetch(origin + '/index.json').then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(350);
  }
  await page.addInitScript(() => {
    if (window !== top) return;
    for (const id of ['one', 'two', 'three']) {
      sessionStorage.setItem('addon-colab/canvas-viewport/' + id, JSON.stringify({ zoom: 0.25, x: 70, y: 60 }));
      // A deliberate Pause, as `savedPaused` in collection-lib.mjs: stories otherwise become interactive
      // (Auto) once the canvas settles, and this check is about the overviews of paused stories.
      const key = 'addon-colab/collection-playback/' + id;
      if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, JSON.stringify([['sample-' + id, false]]));
    }
  });
  const root = page
    .frameLocator('#storybook-preview-iframe')
    .locator('[data-colab-kept]:not([inert]) [data-colab-canvas]');
  const photo = root.locator('img[data-colab-photo]');
  const visit = async (id) => {
    await page.goto(origin + '/?path=/story/colab-collection-' + id + '--collection');
    await photo.waitFor({ timeout: 20000 });
    assert.deepEqual(await photo.evaluate((i) => [i.naturalWidth, i.naturalHeight]), [100, 10]);
    return photo.getAttribute('data-colab-asset');
  };
  // Hold the first image and the story behind it. At 0%, a transparent track made progress invisible.
  // When the image is late, the page swaps in the real story after 180ms (atlas.tsx) and the bar ends
  // as it loads, so the story is held too: the bar stays until one of them arrives.
  const pixels = Promise.withResolvers();
  const endpoint = origin + '/__colab_fit';
  const isFirstStory = (u) =>
    u.origin === origin && u.pathname === '/iframe.html' && u.searchParams.get('id') === frame.storyId;
  await page.route(endpoint, async (route) => {
    if (route.request().headers()['x-colab-fit'] !== 'manifest') await pixels.promise;
    await route.fallback();
  });
  await page.route(isFirstStory, async (route) => {
    await pixels.promise;
    await route.fallback();
  });
  const preview = page.frameLocator('#storybook-preview-iframe');
  const line = preview.getByRole('progressbar', { name: 'Collection preview loading' });
  const checkTrack = async () => {
    try {
      await line.waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await line.getAttribute('aria-valuenow'), '0');
      const bar = await preview.locator('[data-colab-collection-toolbar]').boundingBox();
      const track = await line.boundingBox();
      assert.ok(bar && track);
      assert.deepEqual(track, { x: bar.x, y: bar.y + bar.height, width: bar.width, height: 2 });
      assert.notEqual(await line.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    } finally {
      pixels.resolve();
      await page.unroute(endpoint);
      await page.unroute(isFirstStory);
    }
  };
  // The bar on its own page load: once the page gives up on the held image it never shows that
  // image, so the overview itself is checked on a fresh load with nothing held.
  await page.goto(origin + '/?path=/story/colab-collection-one--collection');
  await checkTrack();
  await line.waitFor({ state: 'hidden', timeout: 8000 });
  // Render every overview image once before relying on it. A cold render can take longer than the
  // 180ms the page waits for an image, and then the page shows the story instead, by design.
  await page.evaluate(async () => {
    const post = (headers) => fetch('/__colab_fit', { method: 'POST', headers, cache: 'no-store' });
    const manifest = await (await post({ 'x-colab-fit': 'manifest' })).json();
    for (const row of manifest.rows)
      for (const level of row.levels) {
        const image = await post({
          'x-colab-fit': level.key,
          'x-colab-revision': manifest.sig,
          'x-colab-scheme': manifest.scheme,
        });
        if (!image.ok) throw Error('Overview ' + level.key + ' failed: ' + image.status);
      }
  });
  const key = await visit('one');
  assert.ok(key);
  assert.equal(await visit('two'), key);
  const switchTo = (id) =>
    root.evaluate(
      (el, storyId) => el.ownerDocument.defaultView.__STORYBOOK_ADDONS_CHANNEL__.emit('selectStory', { storyId }),
      'colab-collection-' + id + '--collection',
    );

  const decoded = await photo.getAttribute('src');
  await root.evaluate((el) => {
    const w = el.ownerDocument.defaultView;
    w.geometry = new Set();
    function sample() {
      if (!w.geometry) return;
      const active = w.document.querySelector('[data-colab-kept]:not([inert]) [data-status]');
      // During a route change both pages can be inert. A sample without
      // an active destination still needs visible outgoing content.
      if (!active || !active.offsetWidth) {
        const cover = w.document.querySelector('[data-colab-handoff] img[data-colab-photo]');
        if (!cover?.naturalWidth || !cover.checkVisibility({ visibilityProperty: true })) {
          w.geometry.add(JSON.stringify(['uncovered transition']));
        }
      } else {
        const b = active.getBoundingClientRect();
        const image = active.querySelector('img[data-colab-photo]');
        const ready = !!active.querySelector('iframe[data-story-frame-open]');
        w.geometry.add(
          JSON.stringify([
            active.clientWidth,
            active.clientHeight,
            b.x,
            b.y,
            ready || !!(image?.complete && image.naturalWidth),
          ]),
        );
      }
      w.requestAnimationFrame(sample);
    }
    sample();
  });
  for (const id of ['one', 'three', 'two']) {
    await switchTo(id);
    const warm = page
      .frameLocator('#storybook-preview-iframe')
      .locator('[data-colab-kept="' + id + '"]:not([inert]) img[data-colab-photo]');
    await warm.waitFor({ timeout: 6000 });
    assert.equal(await warm.getAttribute('src'), decoded);
    assert.equal(await root.locator('iframe').count(), 0);
  }
  await root.locator('[data-status]').click({ timeout: 4000 });
  const iframe = root.locator('iframe[data-story-frame-open]');
  await iframe.waitFor({ state: 'visible', timeout: 8000 });
  assert.ok(await iframe.evaluate((f) => !!f.contentDocument.querySelector('#storybook-root button')));
  assert.equal(await photo.count(), 0);
  await delay(200);
  const samples = await root.evaluate((el) => {
    const w = el.ownerDocument.defaultView;
    const rows = w.geometry;
    w.geometry = null;
    return [...rows].map((row) => JSON.parse(row));
  });
  console.log('Warm return and iframe geometry', samples);
  assert.equal(samples.length, 1);
  assert.deepEqual(samples[0].slice(0, 2), [400, 40]);
  assert.equal(samples[0][4], true);
  await iframe.evaluate((f) => (f.contentDocument.querySelector('#storybook-root button').style.height = '72px'));
  await page.waitForFunction(
    () =>
      document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelector('[data-colab-kept]:not([inert]) [data-status]')?.clientHeight === 72,
    null,
    { timeout: 4000 },
  );
  assert.equal(await visit('one'), key);
  // A collapsed composer still owns a draft. Leave two canvases between
  // visits so retaining only the previous root cannot hide a lost draft.
  await root.focus();
  await page.keyboard.press('c');
  // At 25%, place a seven-pixel marker at the story's top-right corner, next to its resize handle.
  const edgeSurface = root.locator('[data-colab-comment-surface]');
  const edge = await edgeSurface.boundingBox();
  assert.ok(edge);
  await edgeSurface.click({ position: { x: edge.width - 14, y: 3 }, timeout: 4000 });
  const composer = page.frameLocator('#storybook-preview-iframe').locator('[data-colab-draft] textarea');
  await composer.fill('Local draft', { timeout: 8000 });
  await page.keyboard.press('Escape');
  for (const id of ['two', 'three', 'one']) {
    await switchTo(id);
    await page
      .frameLocator('#storybook-preview-iframe')
      .locator('[data-colab-kept="' + id + '"]:not([inert]) [data-colab-canvas]')
      .waitFor({ timeout: 5000 });
  }
  const draft = root.locator('[data-colab-draft-pin]');
  await draft.waitFor({ state: 'visible', timeout: 6000 });
  const marker = await draft.boundingBox();
  assert.ok(marker);
  // Use a real pointer at the pin's outer edge. A locator retry could scroll or change the hit point,
  // hiding a resize handle stealing the click. The handle sits outside the story since #63, so the
  // pin need not overlap it any more; it must be what the pointer hits.
  assert.ok(
    await draft.evaluate((pin) => {
      const b = pin.getBoundingClientRect();
      return pin.contains(pin.ownerDocument.elementFromPoint(b.right - 1, b.y + b.height / 2));
    }),
  );
  await page.mouse.click(marker.x + marker.width - 1, marker.y + marker.height / 2);
  assert.equal(await composer.inputValue({ timeout: 3000 }), 'Local draft');
  assert.equal(await visit('one'), key);
  const displayed = await photo.getAttribute('src');
  const isFrozen = (u) =>
    u.origin === origin && u.searchParams.get('id') === frame.storyId && u.searchParams.get('freeze') === 'finished';
  let resume;
  const held = new Promise((done) => {
    resume = done;
  });
  await page.route(isFrozen, async (route) => {
    await held;
    await route.continue();
  });
  const previous = root.locator('[data-colab-paint="updating"] img[data-colab-retiring-photo]');
  try {
    appendFileSync(file('src/stories/button.css'), '\n/* test revision */\n');
    await previous.waitFor({ state: 'visible', timeout: 8000 });
    assert.equal(await photo.count(), 0);
    assert.equal(await previous.getAttribute('src'), displayed);
    assert.equal(await previous.getAttribute('data-colab-asset'), null);
  } finally {
    resume();
    await page.unroute(isFrozen);
  }
  await iframe.waitFor({ state: 'visible', timeout: 8000 });
  assert.equal(await previous.count(), 0);
  assert.notEqual(await visit('two'), key);
  console.log('Shared overview, physical dimensions, real button handoff and CSS invalidation passed.');

  // Hold the very first Live document, without loading a frozen iframe first.
  let release;
  const delayed = new Promise((done) => {
    release = done;
  });
  const isLive = (u) =>
    u.origin === origin &&
    u.pathname === '/iframe.html' &&
    u.searchParams.get('id') === frame.storyId &&
    !u.searchParams.has('freeze');
  await page.route(isLive, async (route) => {
    await delayed;
    await route.continue();
  });
  const cover = await photo.getAttribute('src');
  // Go Live explicitly: I on a story's title makes it Live and inspects it. (Since #84 a double-click on
  // a paused story opens a comment draft and keeps it paused; check-collection-inspect.mjs covers that.)
  await root.locator('[data-story-frame-title]').focus();
  await page.keyboard.press('i');
  try {
    await root.locator('[data-story-frame-live] iframe').waitFor({ state: 'attached', timeout: 5000 });
    // The overview stays, at the same size, until the Live document is ready.
    assert.equal(await photo.getAttribute('src', { timeout: 1000 }), cover);
    assert.equal(await photo.evaluate((i) => i.closest('[data-status]').clientHeight), 40);
  } finally {
    release();
  }
  const live = root.locator('[data-story-frame-live][data-story-frame-status=ready] iframe[data-story-frame-iframe]');
  await live.waitFor({ timeout: 8000 });
  assert.equal(await photo.count(), 0);
  assert.equal(await live.evaluate((f) => f.clientHeight), 40);
  // End inspection; the story stays Live.
  await page.keyboard.press('Escape');
  await root.locator('[data-inspecting]').waitFor({ state: 'detached', timeout: 3000 });
  const handle = await live.elementHandle();
  await handle.evaluate((f) => {
    const w = f.contentWindow,
      d = f.contentDocument;
    const field = d.body.appendChild(d.createElement('input'));
    field.value = 'draft';
    w.sample = { field, count: 0, finished: 0, cancelled: 0 };
    w.setInterval(() => w.sample.count++, 20);
    w.requestAnimationFrame(function tick() {
      w.sample.count++;
      w.requestAnimationFrame(tick);
    });
  });
  const count = () => handle.evaluate((f) => f.contentWindow.sample.count);
  await delay(120);
  assert.ok((await count()) > 0);
  await switchTo('one');
  await photo.waitFor({ timeout: 6000 });
  const parked = await count();
  await handle.evaluate((f) => {
    const w = f.contentWindow;
    w.setTimeout(() => w.sample.finished++, 60);
    w.clearInterval(w.setTimeout(() => w.sample.cancelled++, 30));
  });
  await delay(320);
  assert.equal(await count(), parked);
  assert.equal(await handle.evaluate((f) => f.contentWindow.sample.finished), 0);
  await switchTo('two');
  await live.waitFor({ timeout: 6000 });
  await delay(200);
  assert.ok((await count()) > parked);
  assert.deepEqual(
    await handle.evaluate((f) => {
      const { field, finished, cancelled } = f.contentWindow.sample;
      return [field.isConnected, field.value, finished, cancelled];
    }),
    [true, 'draft', 1, 0],
  );
  console.log('Parked Live rAF, intervals, timer cancellation and input continuity passed.');
} finally {
  if (server?.pid && server.exitCode === null) {
    const stopped = once(server, 'exit');
    server.kill();
    await stopped;
  }
  await browser?.close();
  rmSync(cwd, { recursive: true, force: true });
}
