// Build first, then COLAB_GUIDANCE=1 pnpm check:browser canvas-control.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import {
  SB,
  COLLECTION_FILE,
  COLLECTION_URL,
  launch,
  waitForCollection,
  waitForOnScreenReady,
  savedPaused,
} from './collection-lib.mjs';
if (process.env.COLAB_GUIDANCE !== '1') process.exit(0);
const port = new URL(SB).port;
const run = promisify(execFile);
async function request(action, args = {}) {
  const { stdout } = await run(process.execPath, [
    'dist/guide.js',
    port,
    'canvas',
    'collection',
    JSON.stringify({ action, ...args }),
  ]).catch((error) => error);
  return JSON.parse(stdout);
}
async function canvas(action, args) {
  const result = await request(action, args);
  assert.equal(result.ok, true, JSON.stringify({ action, args, result }));
  return result.canvas.state;
}
const revision = '2026-12-01T10:00:00.000Z';
const storyId = 'checks-comment-targets--hot-label';
const items = ['a', 'b', 'c', 'far'].map((id, i) => ({
  id,
  storyId,
  position: { x: i === 3 ? 3800 : 550 * i, y: 0 },
  ...(i === 3 ? {} : { sectionId: 'onboarding' }),
}));
const target = {
  storyId,
  title: 'Checks',
  importPath: './fixture',
  selector: 'button',
  role: 'button',
  name: 'Save draft',
  text: 'Save draft',
  html: '<button>',
};
const thread = {
  id: 'first',
  status: 'open',
  author: 'agent',
  createdAt: revision,
  body: 'Original',
  replies: [{ id: 'reply', author: 'user', createdAt: revision, body: 'Keep me' }],
  anchor: { type: 'element', itemId: 'a', target },
};
const file = {
  schemaVersion: 3,
  id: 'collection',
  name: 'Collection',
  view: 'canvas',
  createdAt: revision,
  updatedAt: revision,
  items,
  sections: [{ id: 'onboarding', name: 'Onboarding review' }],
  threads: [
    thread,
    {
      ...thread,
      id: 'resolved',
      replies: [],
      status: 'resolved',
      resolvedAt: revision,
      anchor: { type: 'story', itemId: 'b', storyId, x: 22, y: 24 },
    },
    { ...thread, id: 'general', body: 'Long message\n'.repeat(110), replies: [], anchor: { type: 'collection' } },
    { ...thread, id: 'removed', replies: [], anchor: { ...thread.anchor, itemId: 'gone' } },
    {
      ...thread,
      id: 'detached',
      replies: [],
      anchor: {
        ...thread.anchor,
        target: { ...target, selector: '.removed-button', text: 'Removed', name: 'Removed' },
      },
    },
  ],
};
const write = async () => {
  const bytes = JSON.stringify(file, null, 2) + '\n';
  writeFileSync(COLLECTION_FILE, bytes);
  await new Promise((resolve) => setTimeout(resolve, 600));
  return bytes;
};
const before = await write();
const { page, browser } = await launch({ dpr: 1 });
try {
  await savedPaused(page);
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 4);
  const preview = page.frameLocator('#storybook-preview-iframe');
  const root = preview.locator('[data-colab-canvas]');
  const surface = root.locator('[data-view=canvas]');
  const saved = () => page.evaluate(() => sessionStorage.getItem('addon-colab/canvas-viewport/collection'));
  await preview.locator('[data-story-frame-status=ready]').nth(3).waitFor();
  const initial = await canvas('state');
  assert.match(initial.revision, /^[a-f0-9]{32}$/);
  const planned = await canvas('plan-layout', {
    revision: initial.revision,
    view: 'rows',
    placement: 'here',
    itemIds: 'b,a,c',
  });
  assert.deepEqual(
    planned.positions.map((p) => p.itemId),
    ['b', 'a', 'c'],
  );
  assert.ok(planned.positions[1].position.y > planned.positions[0].position.y);
  assert.deepEqual(planned.affectedNeighbors, []);
  const conflict = await canvas('plan-layout', {
    revision: initial.revision,
    view: 'rows',
    placement: 'right',
    itemIds: 'b',
  });
  assert.equal(conflict.positions, undefined);
  assert.deepEqual(conflict.affectedNeighbors, ['far']);
  const url = page.url();
  await root.focus();
  // A pending wheel save belongs to the person even when the next command arrives immediately.
  const manual = await root.evaluate(async (el) => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 18, bubbles: true, cancelable: true }));
    await new Promise(requestAnimationFrame);
    return new DOMMatrix(getComputedStyle(el.querySelector('[data-view=canvas]')).transform).f;
  });
  const zoom = await canvas('zoom', { scale: 1 });
  assert.equal(zoom.zoom, 1);
  let stored = await saved();
  assert.ok(Math.abs(JSON.parse(stored).y - manual) < 0.01);
  const { stdout } = await run(
    'node_modules/.bin/storybook',
    [
      'tools',
      '--attach',
      '--port',
      port,
      '--json',
      'colab-guide',
      'canvas',
      '--collectionId',
      'collection',
      '--action',
      'fit',
      '--sectionId',
      'onboarding',
      '--zoomOut',
    ],
    { env: { ...process.env, COLAB_CHECK_COLLECTION_DIR: process.env.COLLECTION_DIR } },
  );
  assert.equal(JSON.parse(stdout).confirmed, true);
  const fit = await canvas('state');
  assert.ok(fit.zoom < 0.9 && fit.zoom > initial.zoom);
  assert.ok(await root.evaluate((el) => document.activeElement === el));
  assert.ok(
    await root.evaluate((el) => {
      const area = el.getBoundingClientRect();
      const inside = (node) => {
        const r = node.getBoundingClientRect();
        return r.left >= area.left && r.right <= area.right && r.top >= area.top && r.bottom <= area.bottom;
      };
      return (
        Array.from(
          el.querySelectorAll(
            '[data-colab-section],[data-colab-section-bar],[data-colab-item]:not([data-colab-item="far"])',
          ),
        ).every(inside) && el.querySelector('[data-colab-item="far"]').getBoundingClientRect().left > area.right
      );
    }),
  );
  const x = () => surface.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).e);
  const start = await x();
  await canvas('pan', { direction: 'right', large: true });
  assert.ok(Math.abs((await x()) - start + 200) < 0.01);
  assert.equal(page.url(), url);
  const selected = await canvas('select', { itemIds: 'b,a' });
  assert.deepEqual(selected.selection, ['b', 'a']);
  assert.equal(new URL(page.url()).searchParams.get('frame'), 'a');
  assert.equal((await canvas('fit', { selection: true })).clipped, false);
  const commentMode = preview.locator('[data-colab-comment-mode]');
  {
    const chrome = async (hide) => {
      await page.evaluate(() =>
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: '≥', code: 'Period', altKey: true, bubbles: true, cancelable: true }),
        ),
      );
      await preview
        .locator('html[data-colab-chrome-hidden]')
        .waitFor({ state: hide ? 'attached' : 'detached', timeout: 5000 });
    };
    assert.equal((await canvas('sidebar', { mode: 'open' })).sidebarVisible, true);
    await chrome(true);
    const hidden = await canvas('state');
    assert.equal(hidden.sidebar, true);
    assert.equal(hidden.sidebarVisible, false);
    assert.equal((await canvas('pan', { direction: 'left' })).sidebarVisible, false);
    assert.equal((await canvas('sidebar', { mode: 'close' })).sidebar, false);
    assert.equal((await request('sidebar', { mode: 'open' })).error, 'not visible');
    await chrome(false);
    assert.equal((await canvas('state')).sidebar, false);
    assert.equal((await canvas('sidebar', { mode: 'open' })).sidebarVisible, true);
    assert.equal((await canvas('fit', { sectionId: 'onboarding' })).clipped, false);
    const discussion = (threadId, mode = 'open') => canvas('discussion', { threadId, mode });
    assert.equal((await discussion('first')).discussion, 'pin');
    assert.equal((await discussion('first')).discussion, 'pin');
    // An explicit show must outlive the automatic visibility of an open discussion.
    await canvas('pins', { mode: 'show' });
    const editor = preview.locator('[data-colab-discussion=first] textarea');
    await editor.fill('Unsent');
    assert.equal((await request('discussion', { threadId: 'first', mode: 'close' })).error, 'busy');
    await root.focus();
    assert.equal((await discussion('first', 'close')).sidebar, true);
    assert.equal((await canvas('state')).pinsVisible, true);
    const beforeInterrupt = await surface.evaluate((el) => el.style.transform);
    await root.evaluate((el) => {
      const observer = new MutationObserver(() => {
        if (!el.querySelector('[data-colab-pin="resolved"][data-open]')) return;
        observer.disconnect();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
      });
      observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-open'] });
    });
    assert.equal((await request('discussion', { threadId: 'resolved', mode: 'open' })).error, 'interrupted');
    await page.waitForTimeout(300);
    assert.equal(
      await surface.evaluate((el) => el.style.transform),
      beforeInterrupt,
      'no delayed camera focus after typing',
    );
    await discussion('resolved', 'close');
    assert.equal((await discussion('resolved')).threadId, 'resolved');
    assert.equal((await discussion('general')).discussion, 'sidebar');
    await discussion('first');
    assert.equal(await editor.inputValue(), 'Unsent');
    await discussion('first', 'close');
    assert.equal((await canvas('sidebar', { mode: 'close' })).sidebar, false);
    const pin = preview.locator('[data-colab-pin=first]');
    const panel = preview.locator('[data-colab-discussion=first]');
    const sidebar = (mode) => canvas('sidebar', { mode });
    const pins = (mode) => canvas('pins', { mode });
    await pins('show');
    assert.equal((await discussion('detached')).discussion, 'pin');
    assert.ok(await preview.locator('[data-colab-pin=detached][data-state=detached]').isVisible());
    assert.equal((await discussion('first')).sidebar, false);
    // A thread without a pin shows the list while it is open, and leaves the setting alone.
    const removed = await discussion('removed');
    assert.deepEqual([removed.discussion, removed.sidebar, removed.sidebarVisible], ['sidebar', false, true]);
    assert.equal((await sidebar('close')).threadId, null);
    assert.equal((await discussion('first')).sidebarVisible, false);
    assert.ok(await panel.isVisible());
    // Put the open pin in the strip the list will occupy.
    const areaBox = await root.boundingBox();
    for (let i = 0; i < 8; i++) {
      if ((await pin.boundingBox()).x > areaBox.x + areaBox.width - 260) break;
      await canvas('pan', { direction: 'left', large: true });
    }
    assert.equal((await canvas('state')).discussion, 'pin');
    for (const mode of ['open', 'close']) {
      const state = await sidebar(mode);
      assert.equal(state.discussion, 'pin');
      assert.equal(state.pinsVisible, true);
      assert.ok(await panel.isVisible());
      assert.equal(await editor.inputValue(), 'Unsent');
    }
    await canvas('fit', { itemId: 'far' });
    assert.equal((await canvas('state')).discussion, null);
    assert.equal((await discussion('first')).discussion, 'pin');
    await root.evaluate((el) => {
      el.addEventListener(
        'colab-guide-canvas',
        () => {
          const pin = el.querySelector('[data-colab-pin="first"]');
          document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          pin.click();
          queueMicrotask(() => pin.click());
        },
        { once: true },
      );
    });
    assert.equal((await request('discussion', { threadId: 'first', mode: 'close' })).error, 'interrupted');
    await panel.waitFor();
    await root.focus();
    assert.equal((await canvas('state')).threadId, 'first');
    await discussion('first', 'close');
    assert.ok(await pin.isVisible());
    await pin.click();
    await panel.waitFor();
    assert.equal((await sidebar('open')).discussion, 'pin');
    assert.equal((await sidebar('close')).discussion, 'pin');
    await root.focus();
    assert.equal((await canvas('state')).sidebar, false);
    await pins('hide');
    assert.equal(await pin.count(), 0);
    assert.equal(await panel.count(), 0);
    assert.equal((await request('discussion', { mode: 'open', threadId: 'first' })).error, 'pins hidden');
    assert.equal((await sidebar('open')).pinsVisible, false);
    assert.equal((await discussion('first')).discussion, 'sidebar');
    await discussion('first', 'close');
    // The person's own click still takes the canvas to the story, and that view is theirs: it is saved.
    assert.equal(await saved(), stored);
    const beforeClick = await surface.evaluate((el) => el.style.transform);
    await preview.locator('[data-colab-thread-row=first]').click();
    await root.focus();
    await page.waitForTimeout(600);
    assert.notEqual(await surface.evaluate((el) => el.style.transform), beforeClick);
    stored = await saved();
    const closed = await sidebar('close');
    assert.deepEqual([closed.pinsVisible, closed.threadId], [false, null]);
    await pins('show');
    assert.ok(await pin.isVisible());
    assert.equal(await commentMode.count(), 0, 'the agent never turns comment mode on');
  }
  assert.equal(await saved(), stored);
  assert.equal(readFileSync(COLLECTION_FILE, 'utf8'), before);
  await page.reload();
  await waitForCollection(page, 4);
  assert.equal((await canvas('state')).primary, 'a');
  assert.equal((await canvas('state')).zoom, JSON.parse(stored).zoom);
  {
    assert.equal((await canvas('pins', { mode: 'hide' })).pinsVisible, false);
    assert.equal((await request('discussion', { threadId: 'first', mode: 'open' })).error, 'pins hidden');
  }
  await page.goto(COLLECTION_URL + '&frame=b');
  await waitForCollection(page, 4);
  assert.equal((await canvas('state')).primary, 'b');
  await page.goBack();
  await waitForCollection(page, 4);
  assert.equal((await canvas('state')).primary, 'a');
  await canvas('fit', { itemId: 'a' });
  await root.locator('[data-colab-item=a] [data-story-frame-title]').dblclick();
  await page.locator('[data-colab-back-to-collection="collection"]').click();
  await waitForCollection(page, 4);
  await page.waitForURL((url) => url.searchParams.get('frame') === 'a');
  assert.equal((await canvas('state')).primary, 'a');
  file.items.at(-1).position.y = 30000;
  await write();
  await page.reload();
  await waitForCollection(page, 4);
  assert.equal(
    (await request('plan-layout', { revision: initial.revision, view: 'rows', placement: 'here', itemIds: 'a,b' }))
      .error,
    'invalid target',
  );
  const clipped = await canvas('fit');
  assert.equal(clipped.zoom, 0.1);
  assert.equal(clipped.clipped, true);
  const far = preview.locator('[data-colab-item=far]');
  const delayed = async (signal) => {
    // The other stories have the same URL and load one at a time: one still waiting would be taken for `far`.
    await waitForOnScreenReady(page);
    const block = Promise.withResolvers();
    const loading = Promise.withResolvers();
    const handler = async (route) => {
      loading.resolve();
      await block.promise;
      await route.continue().catch(() => {});
    };
    const url = '**/iframe.html*' + storyId + '*';
    await page.route(url, handler);
    try {
      const result = request('fit', { itemId: 'far' });
      await Promise.race([
        loading.promise,
        result.then((r) => {
          throw Error('Expected a pending frame ' + JSON.stringify(r));
        }),
      ]);
      if (!signal) {
        block.resolve();
        const reply = await result;
        assert.equal(reply.ok, true, JSON.stringify(reply));
        assert.equal(reply.canvas.state.clipped, false);
        const [view, box] = await Promise.all([root.boundingBox(), far.boundingBox()]);
        assert.ok(box.y >= view.y - 1 && box.y + box.height <= view.y + view.height + 1);
        return;
      }
      const start = Date.now();
      await signal();
      const reply = await result;
      assert.ok(
        [
          'interrupted',
          'navigation changed',
          'layout changed',
          'tabs changed',
          'frame unavailable',
          'not found',
        ].includes(reply.error),
        JSON.stringify(reply),
      );
      assert.ok(Date.now() - start < 6000, 'a user interruption must not wait for the broker timeout');
    } finally {
      block.resolve();
      await page.unroute(url, handler);
    }
  };
  await delayed();
  await page.reload();
  await waitForCollection(page, 4);
  await delayed(() => root.dispatchEvent('wheel', { deltaY: 60 }));
  await far.locator('[data-story-frame-status=ready]').waitFor();
  const afterWheel = await surface.evaluate((el) => el.style.transform);
  await page.waitForTimeout(200);
  assert.equal(await surface.evaluate((el) => el.style.transform), afterWheel);
  await root.focus();
  await page.keyboard.press('Shift+1');
  await page.reload();
  await waitForCollection(page, 4);
  await delayed(() => root.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))));
  await far.locator('[data-story-frame-status=ready]').waitFor();
  await page.reload();
  await waitForCollection(page, 4);
  await delayed(() => page.goto(COLLECTION_URL + '&frame=c'));
  await waitForCollection(page, 4);
  assert.equal((await canvas('state')).primary, 'c');
  await delayed(async () => {
    file.items.pop();
    await write();
  });
  assert.equal(await far.count(), 0);
  file.items.push({ id: 'far', storyId, position: { x: 3800, y: 30000 } });
  file.threads.push({
    ...thread,
    id: 'bare',
    replies: [],
    anchor: { ...thread.anchor, itemId: 'far', target: { ...target, text: '', html: '', name: undefined } },
  });
  const unsafe = await write();
  await page.reload();
  await waitForCollection(page, 4);
  assert.equal((await request('sidebar', { mode: 'open' })).error, 'unsafe view');
  assert.equal((await canvas('state')).sidebar, false);
  assert.equal(readFileSync(COLLECTION_FILE, 'utf8'), unsafe);
  // The dimmed pin at a story scroller's edge still owns a real discussion.
  const inbox = 'checks-comment-targets--inner-scroll';
  const text = 'Reply to message 15';
  file.items = [{ id: 'c', storyId: inbox, position: { x: 0, y: 0 } }];
  file.sections = [];
  file.threads = [
    {
      ...thread,
      anchor: {
        type: 'element',
        itemId: 'c',
        target: {
          ...target,
          storyId: inbox,
          selector: 'li:nth-of-type(15) > button',
          name: text,
          text,
          html: '<button type="button">Reply to message 15</button>',
        },
      },
    },
  ];
  const scrollable = await write();
  await page.reload();
  await waitForCollection(page, 1);
  assert.equal((await canvas('discussion', { mode: 'open', threadId: 'first' })).discussion, 'pin');
  await root.locator('iframe[data-story-frame-iframe]').evaluate((frame) => {
    frame.contentDocument.querySelector('[data-testid=inbox-list]').scrollTop = 0;
  });
  await root.locator('[data-colab-pin=first][data-state=hidden]').waitFor({ timeout: 4000 });
  assert.equal((await canvas('state')).discussion, 'pin');
  assert.equal((await canvas('sidebar', { mode: 'open' })).discussion, 'pin');
  assert.equal(readFileSync(COLLECTION_FILE, 'utf8'), scrollable);
  console.log('Verified native camera transforms, URL, comments, layout and file isolation.');
  console.log('CANVAS_GUIDE_COMPLETE');
} finally {
  await browser.close();
}
