// The agent on the canvas, against a real dev server:
// - a story file saved while no agent is active shows no agent;
// - after a tool call, an edit shows the agent on that component's stories and no others;
// - show_presence shows its message, then a check, then goes away;
// - the end-of-turn hook asks for a comment once, and not after the agent has commented.
// Run with `pnpm check:browser collection-agent-presence`.
import { writeCommentCollection } from './comments-lib.mjs';
import { readFileSync, writeFileSync } from 'node:fs';

import {
  check,
  COLLECTION_ID,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  savedPaused,
  SB,
  waitForCollection,
  writeCollection,
} from './collection-lib.mjs';

const FILE = new URL('../src/stories/Button.tsx', import.meta.url);
const original = readFileSync(FILE, 'utf8');
const edit = (n) => writeFileSync(FILE, `${original}// agent presence check ${n}\n`);

const post = async (path, body) => {
  const response = await fetch(`${SB}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  return response.json();
};
const tool = async (name, args = {}) => {
  const { result } = await post('/colab/mcp', {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  if (result.isError) throw new Error(result.content[0].text);
  return JSON.parse(result.content[0].text);
};
const hook = (event) => post('/colab/agent-hook', event);

await writeCollection();
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 4);

const badges = () =>
  page.evaluate(() =>
    [
      ...document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelectorAll('[data-colab-agent-presence]'),
    ].map((badge) => ({
      story: badge.closest('[data-colab-item]').getAttribute('data-colab-item-story'),
      state: badge.getAttribute('data-state'),
      text: badge.lastElementChild.textContent,
    })),
  );
const settles = async (expected, timeout = 10000) => {
  const until = Date.now() + timeout;
  let shown;
  do {
    shown = await badges();
    if (JSON.stringify(shown) === JSON.stringify(expected)) return true;
    await page.waitForTimeout(100);
  } while (Date.now() < until);
  console.log('       shown:', JSON.stringify(shown));
  return false;
};
const at = (story, state, text) => ({ story, state, text });

try {
  // Ends any turn an earlier check left open.
  await hook({ hook_event_name: 'Stop', stop_hook_active: true });
  edit(1);
  await page.waitForTimeout(2500);
  check('an edit while no agent is active shows no agent', (await badges()).length === 0, await badges());

  await tool('list_collections');
  edit(2);
  check(
    "an agent's edit to Button.tsx shows it on the Button stories only",
    await settles([
      at('example-button--primary', 'working', 'Editing'),
      at('example-button--secondary', 'working', 'Editing'),
    ]),
  );
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  const storyIds = ['example-button--primary', 'example-button--secondary'];
  await tool('show_presence', { storyIds, state: 'working', message: 'Rounding corners' });
  check('show_presence shows its message', await settles(storyIds.map((id) => at(id, 'working', 'Rounding corners'))));
  await tool('show_presence', { storyIds, state: 'done' });
  check('then that it is done', await settles(storyIds.map((id) => at(id, 'done', 'Done'))));
  check('and goes away', await settles([]));

  const first = await hook({ hook_event_name: 'Stop', stop_hook_active: false });
  check(
    'the end-of-turn hook asks for a comment on the changed story',
    first.decision === 'block' && first.reason.includes(`example-button--primary (in ${COLLECTION_ID})`),
    first,
  );
  await tool('start_thread', {
    collectionId: COLLECTION_ID,
    body: 'The button has rounder corners now.',
    anchor: { type: 'story', storyId: 'example-button--primary' },
  });
  check('commenting clears the change', (await tool('list_uncommented_changes')).count === 0);
  const second = await hook({ hook_event_name: 'Stop', stop_hook_active: false });
  check('and the hook lets the agent stop', second.decision === undefined, second);
  // Two widths of the same story must verify the same announcement independently.
  const storyId = 'example-page--logged-out';
  await page.goto('about:blank');
  await writeCommentCollection({
    view: 'canvas',
    items: [390, 500].map((width, i) => ({
      id: 'copy-' + i,
      storyId,
      viewport: { width },
      position: { x: i * 440, y: 0 },
    })),
  });
  await savedPaused(page, { [COLLECTION_ID]: ['copy-0'] });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 2);
  const preview = page.frameLocator('#storybook-preview-iframe');
  const firstCopy = preview.locator('[data-colab-item="copy-0"]');
  const secondCopy = preview.locator('[data-colab-item="copy-1"]');
  for (const copy of [firstCopy, secondCopy]) await copy.locator('[data-story-frame-status="ready"]').waitFor();
  const iframe = firstCopy.locator('iframe[data-story-frame-iframe]');
  const heading = iframe.contentFrame().locator('#storybook-root h2');
  const badge = firstCopy.locator('[data-colab-agent-presence]');
  const placed = (kind) => firstCopy.locator('[data-placement="' + kind + '"]:visible').waitFor();
  const general = () => firstCopy.locator('[data-placement="title"]:visible,[data-placement="edge"]:visible').waitFor();
  const announce = (anchor, anchorKind = 'heading') =>
    tool('show_presence', { storyIds: [storyId], state: 'working', message: 'Editing', anchor, anchorKind });
  const before = JSON.stringify(readCollection());
  const camera = () => preview.locator('[data-view=canvas]').getAttribute('style');
  const initial = await camera();
  const originalFrame = await iframe.elementHandle();
  await iframe.evaluate((el) => {
    el.dataset.reloads = '0';
    el.addEventListener('load', () => (el.dataset.reloads = String(+el.dataset.reloads + 1)));
  });
  const title = firstCopy.locator('[data-story-frame-title]');
  await title.focus();
  await announce('Pages in Storybook');
  await placed('heading');
  await secondCopy.locator('[data-placement=heading]').waitFor();
  const mounted = await badge.elementHandle();
  const previous = await badge.boundingBox();
  check(
    'one live announcement across widths',
    (await preview.locator('[role=status][aria-label="Agent activity"]').textContent()) ===
      'Page / Logged Out. Agent working: Editing',
  );
  check(
    'one status per copy, no pointer or keyboard interception',
    (await badges()).length === 2 &&
      (await title.evaluate((el) => el === el.ownerDocument.activeElement)) &&
      (await badge.evaluate(
        (el) =>
          el.getAttribute('role') === 'img' &&
          getComputedStyle(el).pointerEvents === 'none' &&
          getComputedStyle(el.firstElementChild, '::after').animationName === 'none',
      )),
  );
  const status = await preview.locator('[role=status][aria-label="Agent activity"] span').elementHandle();
  await status.evaluate((el) => {
    let changes = 0;
    const observer = new MutationObserver(() => ++changes);
    observer.observe(el, { characterData: true, childList: true, subtree: true });
    el.updates = () => changes;
  });
  // An existing pin at the preferred spot wins. The badge must find another side.
  await badge.evaluate((el) => {
    const layer = el.closest('[data-colab-item]').querySelector('[data-colab-comment-layer]');
    const box = el.getBoundingClientRect(),
      rect = layer.getBoundingClientRect();
    const pin = layer.ownerDocument.createElement('span');
    pin.dataset.colabPin = 'obstacle';
    Object.assign(pin.style, {
      position: 'absolute',
      left: box.left - rect.left + 'px',
      top: box.top - rect.top + 'px',
      width: '28px',
      height: '28px',
    });
    layer.append(pin);
  });
  await page.waitForTimeout(100);
  check('an existing pin takes priority', (await badge.boundingBox()).y !== previous.y);
  await firstCopy.locator('[data-colab-pin=obstacle]').evaluate((el) => el.remove());
  await announce('Acme');
  await firstCopy.locator('[aria-description="Acme"]').waitFor();
  check(
    'same message retargets the existing badge',
    (await mounted.evaluate((el) => el.isConnected)) && (await badge.boundingBox()).y !== previous.y,
  );
  await announce('Pages in Storybook');
  await firstCopy.locator('[aria-description="Pages in Storybook"]').waitFor();
  await heading.evaluate((el) => {
    const duplicate = el.cloneNode(true);
    duplicate.id = 'duplicate';
    duplicate.style.cssText = 'position:absolute;top:3000px';
    el.parentElement.append(duplicate);
  });
  await general();
  check(
    'offscreen duplicate affects only its own document',
    await secondCopy.locator('[data-placement=heading]').isVisible(),
  );
  await heading.first().evaluate((el) => el.ownerDocument.getElementById('duplicate').remove());
  await placed('heading');
  await heading.evaluate((el) => (el.hidden = true));
  await general();
  await heading.evaluate((el) => (el.hidden = false));
  await placed('heading');
  await heading.evaluate((el) => {
    const root = el.closest('#storybook-root');
    const query = root.querySelectorAll.bind(root);
    root.dataset.searches = '0';
    root.querySelectorAll = (selector) => {
      if (selector.includes('h1,h2')) root.dataset.searches = String(+root.dataset.searches + 1);
      return query(selector);
    };
    root.querySelector('h1').style.opacity = '.9';
    el.nextElementSibling.style.opacity = '.9';
    el.ownerDocument.dispatchEvent(new Event('scroll'));
  });
  await firstCopy.evaluate((el) => el.closest('[data-colab-canvas]').dispatchEvent(new Event('colab-canvas-moved')));
  await page.waitForTimeout(100);
  check(
    'scroll, canvas movement and unrelated animation reuse the match',
    await heading.evaluate((el) => el.closest('#storybook-root').dataset.searches === '0'),
  );
  // Accessible names can come from another subtree, an image or displayed text.
  await heading.evaluate((el) => {
    el.insertAdjacentHTML('afterend', '<div id="label"><span id="nested">Pages in Storybook</span></div>');
    el.setAttribute('aria-labelledby', 'label');
  });
  await page.waitForTimeout(80);
  await heading.evaluate((el) => (el.ownerDocument.getElementById('nested').textContent = 'Changed'));
  await general();
  await heading.evaluate((el) => {
    el.removeAttribute('aria-labelledby');
    el.innerHTML = '<img alt="Pages in Storybook" width="160" height="25">';
  });
  await placed('heading');
  await heading.evaluate((el) => (el.firstElementChild.alt = 'Changed'));
  await general();
  await heading.evaluate((el) => {
    el.innerHTML = '<span>Pages in Storybook</span><span>Changed</span>';
    el.insertAdjacentHTML(
      'afterend',
      '<style>h2 span:last-child, .swap h2 span:first-child{display:none}.swap h2 span:last-child{display:inline}</style>',
    );
  });
  await placed('heading');
  await heading.evaluate((el) => (el.nextElementSibling.textContent = 'h2 span:first-child{display:none}'));
  await general();
  await heading.evaluate(
    (el) =>
      (el.nextElementSibling.textContent =
        'h2 span:last-child,.swap h2 span:first-child,[data-swap] h2 span:first-child{display:none}.swap h2 span:last-child,[data-swap] h2 span:last-child{display:inline}'),
  );
  await placed('heading');
  await heading.evaluate((el) => el.parentElement.setAttribute('data-swap', ''));
  await general();
  await heading.evaluate((el) => el.parentElement.removeAttribute('data-swap'));
  await placed('heading');
  await heading.evaluate((el) => el.parentElement.classList.add('swap'));
  await general();
  await heading.evaluate((el) => {
    el.parentElement.classList.remove('swap');
    el.textContent = 'Pages in Storybook';
  });
  await placed('heading');
  await heading.evaluate((el) => {
    const doc = el.ownerDocument;
    const scroller = doc.createElement('div');
    scroller.style.cssText = 'height:80px;overflow:auto';
    const section = doc.createElement('section');
    section.style.cssText = 'height:58px;padding:10px;margin:0';
    section.innerHTML = '<div id="tiny" style="width:6px;height:6px"></div>';
    el.before(scroller);
    scroller.append(section, doc.createElement('div'));
    scroller.lastElementChild.style.height = '200px';
  });
  await announce('tiny', 'id');
  await placed('section');
  const tiny = iframe.contentFrame().locator('#tiny');
  await tiny.evaluate((el) => (el.parentElement.parentElement.scrollTop = 110));
  await general();
  await tiny.evaluate((el) => (el.parentElement.parentElement.scrollTop = 0));
  await placed('section');
  await tiny.evaluate((el) => (el.style.transform = 'translateY(68px)'));
  await general();
  await tiny.evaluate((el) => (el.style.transform = 'none'));
  await placed('section');
  await tiny.evaluate((el) => el.parentElement.append(el.ownerDocument.createElement('article')));
  await general();
  await tiny.evaluate((el) => {
    el.style.width = '80px';
    el.style.height = '24px';
  });
  await placed('id');
  check(
    'a clipped tiny target falls back, and only an unambiguous section qualifies',
    (await badge.getAttribute('aria-description')) === 'tiny',
  );
  check(
    'presence leaves the camera, document and collection alone',
    initial === (await camera()) &&
      (await originalFrame.evaluate(
        (el) => el.isConnected && el.dataset.reloads === '0' && !!el.contentDocument.getElementById('tiny'),
      )) &&
      before === JSON.stringify(readCollection()),
  );
  await announce('Pages in Storybook');
  await placed('heading');
  const liveUrl = (url) => url.pathname.endsWith('/iframe.html') && url.searchParams.get('id') === storyId;
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    liveUrl,
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await Promise.all([
      page.waitForRequest((request) => liveUrl(new URL(request.url()))),
      firstCopy.locator('[data-story-frame-live-toggle]').click(),
    ]);
    await general();
    check('loading a Live replacement drops the outgoing precision', await mounted.evaluate((el) => el.isConnected));
  } finally {
    release();
  }
  await firstCopy.locator('[data-story-frame-live][data-story-frame-status=ready]').waitFor();
  await placed('heading');
  check(
    'switching to Live re-verifies in the new document',
    !(await originalFrame.evaluate((el) => el.isConnected).catch(() => false)) &&
      (await mounted.evaluate((el) => el.isConnected)),
  );
  await heading.evaluate((el) => {
    el.innerHTML = '<span>Pages in Storybook</span><span>Another title</span>';
    el.insertAdjacentHTML(
      'beforebegin',
      '<style>h2 span:last-child, :checked + h2 span:first-child{display:none}:checked + h2 span:last-child{display:inline}</style><input type="checkbox" />',
    );
  });
  await placed('heading');
  await heading.evaluate((el) => el.previousElementSibling.click());
  await general();
  await heading.evaluate((el) => el.previousElementSibling.click());
  await placed('heading');
  check(
    'the native checkbox changes the visible heading without a DOM mutation',
    (await badge.getAttribute('aria-description')) === 'Pages in Storybook',
  );
  await heading.evaluate((el) => {
    el.previousElementSibling.remove();
    el.previousElementSibling.textContent =
      'h2 span:last-child,h2:hover span:first-child{display:none}h2:hover span:last-child{display:inline}';
    el.style.height = '50px';
  });
  await heading.hover();
  await general();
  await page.mouse.move(1, 1);
  await placed('heading');
  check(
    'a hover-only name change drops and restores the heading',
    (await badge.getAttribute('aria-description')) === 'Pages in Storybook',
  );
  await heading.evaluate((el) => {
    const style = el.ownerDocument.createElement('style');
    style.textContent = '@keyframes hideHeading {from{opacity:1}to{opacity:0}}';
    el.ownerDocument.head.append(style);
    el.style.animation = 'hideHeading 160ms forwards';
  });
  await general();
  await heading.evaluate((el) => (el.style.animation = 'none'));
  await placed('heading');
  check(
    'a completed fade drops the precise badge until the heading returns',
    (await badge.getAttribute('aria-description')) === 'Pages in Storybook',
  );
  check(
    'geometry and retargeting leave the announcement alone',
    await status.evaluate((el) => el.isConnected && el.updates() === 0),
  );
  await tool('show_presence', { storyIds: [storyId], state: 'done' });
  await general();
  check(
    'completion updates the same announcement once',
    await status.evaluate((el) => el.isConnected && el.updates() === 1 && el.textContent.includes('Agent done')),
  );
  check('an unanchored completion clears precision', (await badge.getAttribute('aria-description')) === 'Story frame');
  // A full-height wrapper leaves no adjacent room once its title is offscreen.
  const pageBody = secondCopy
    .locator('iframe[data-story-frame-iframe]')
    .contentFrame()
    .locator('#storybook-root article');
  await pageBody.evaluate((el) => {
    el.id = 'whole';
    el.style.minHeight = '2200px';
  });
  await announce('whole', 'id');
  const area = await preview.locator('[data-colab-canvas]').boundingBox();
  await page.mouse.move(area.x + 10, area.y + 200);
  await page.mouse.wheel(0, 260);
  await secondCopy.locator('[data-placement=edge]:visible').waitFor();
  check(
    'full-frame wrapper keeps general status after panning',
    (await secondCopy.boundingBox()).y < area.y &&
      (await secondCopy.locator('[data-colab-agent-presence]').getAttribute('aria-description')) === 'Story frame',
  );
  await tool('show_presence', { storyIds: [storyId], state: 'done' });
  check('no page errors', errors.length === 0, errors);
} finally {
  writeFileSync(FILE, original);
  await browser.close();
}
done();
