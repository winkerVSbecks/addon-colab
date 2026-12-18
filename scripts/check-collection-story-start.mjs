// Starting a thread from a story page (src/manager/story-commenting.ts, StoryCommentingHost.tsx):
// - the Comment tool, the panel's button and `C` (with the focus in the manager and in the story) turn
//   picking on and show the Comments panel; Escape leaves it from both;
// - the outline is on the element under the pointer, also with Storybook's zoom, a toolbar viewport, a
//   scrolled story and an inner scroll box, whose hidden rows cannot be picked; the story gets no events,
//   its DOM is not touched, and other addons' highlights are picked through;
// - marks go while picking and come back after, the new thread's among them, and the story is clickable;
// - the thread is tied to the same element and point on the canvas, and one started there has a mark here;
// - several collections: the box has a chooser that remembers the choice; one: it says which;
// - no collection: the first comment creates the Inbox, a second story's reuses it, a cancelled one and an
//   open box create nothing;
// - a draft stays with its story; a save in flight cannot be sent twice, nor its text changed; a failed save
//   keeps the text;
// - a press right after picking starts, before a new story has rendered, does not reach the story.
// Writes screenshots to $OUT. Run with `pnpm check:browser story-start`.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

import { check, COLLECTION_FILE, COLLECTION_URL, done, launch, readCollection, SB } from './collection-lib.mjs';
import { setAside } from './collections-aside.mjs';
import { elementPinCheck, showItem, startThread, writeCommentCollection } from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const HEADER = 'example-header--logged-out';
const BUTTON = 'example-button--primary';
const LARGE = 'example-button--large';
const SECONDARY = 'example-button--secondary';
const INNER = 'checks-comment-targets--inner-scroll';
const TALL = 'checks-comment-targets--tall-list';
const INBOX_FILE = new URL('inbox.json', COLLECTION_FILE);
const SECOND_FILE = new URL('second.json', COLLECTION_FILE);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const settle = (ms = 600) => new Promise((resolve) => setTimeout(resolve, ms));

// The checks share one collections folder, and earlier ones leave collections that hold the same
// stories. Set them aside so this check decides which collections each story is in. They are put back
// when it ends, also when it is stopped or killed (see collections-aside.mjs).
// Its own files go first, then what was set aside comes back (the handlers run in this order).
process.on('exit', () => {
  rmSync(INBOX_FILE, { force: true });
  rmSync(SECOND_FILE, { force: true });
});
setAside(fileURLToPath(new URL('.', COLLECTION_FILE)), 'story-start', [basename(fileURLToPath(COLLECTION_FILE))]);

rmSync(INBOX_FILE, { force: true });
rmSync(SECOND_FILE, { force: true });
const item = (storyId, i) => ({ id: `item-${storyId}`, storyId, position: { x: i * 2000, y: 0 } });
await writeCommentCollection({ items: [HEADER, BUTTON, INNER, TALL].map(item), threads: [] });
// The header twice: a thread is tied to the first of the two.
writeFileSync(
  SECOND_FILE,
  JSON.stringify({
    ...readCollection(),
    id: 'second',
    name: 'Second look',
    items: [
      { id: 'first-header', storyId: HEADER },
      { id: 'again-header', storyId: HEADER },
    ],
  }),
);
await settle();

const { browser, context, page, errors } = await launch({ dpr: 2, width: 1400, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const panel = page.locator('[data-colab-comments-panel]');
const tool = page.locator('[data-colab-comment-tool]');
const layer = page.locator('[data-colab-story-commenting="picking"] [data-colab-comment-surface]');
const hover = page.locator('[data-colab-hover]');
const box = page.locator('[data-colab-draft]');
const text = box.locator('textarea');
const send = box.locator('[data-colab-submit="thread"]');
const hint = panel.locator('[data-colab-picking-hint]');
const inStory = (fn, arg) => preview.locator('body').evaluate(fn, arg);
const gone = (locator, timeout = 5000) =>
  locator.waitFor({ state: 'detached', timeout }).then(
    () => true,
    () => false,
  );
const there = (locator, timeout = 5000) =>
  locator.waitFor({ timeout }).then(
    () => true,
    () => false,
  );
const until = async (test, timeout = 5000) => {
  const end = Date.now() + timeout;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > end) return false;
    await page.waitForTimeout(30);
  }
};
const marks = () =>
  inStory(() =>
    [...document.querySelectorAll('#storybook-highlights-root > div[popover]:not(#storybook-highlights-menu)')]
      .filter((el) => el.style.borderImageSource.includes('svg'))
      .map((el) => />([^<>]+)<\/text>/.exec(decodeURIComponent(el.style.borderImageSource))?.[1])
      .sort(),
  );
const marksAre = async (name, want) =>
  check(name, await until(async () => JSON.stringify(await marks()) === JSON.stringify(want)), await marks());

/** An element of the story on the manager's page, at any zoom. Not from the addon's own geometry. */
const onPage = (selector) =>
  page.evaluate((selector) => {
    const iframe = document.querySelector('#storybook-preview-iframe');
    const o = iframe.getBoundingClientRect();
    const scale = o.width / iframe.offsetWidth;
    const r = iframe.contentDocument.querySelector(`#storybook-root ${selector}`).getBoundingClientRect();
    const [left, top, width, height] = [
      o.left + r.left * scale,
      o.top + r.top * scale,
      r.width * scale,
      r.height * scale,
    ];
    return { left, top, width, height, x: left + width / 2, y: top + height / 2, scale };
  }, selector);
const outlineIsOn = async (name, selector) => {
  const at = await onPage(selector);
  await page.mouse.move(at.x - 3, at.y);
  await page.mouse.move(at.x, at.y);
  let off;
  const ok = await until(async () => {
    const b = await hover.boundingBox({ timeout: 500 });
    off = Math.max(
      Math.abs(b.x - at.left),
      Math.abs(b.y - at.top),
      Math.abs(b.width - at.width),
      Math.abs(b.height - at.height),
    );
    return off < 1;
  }, 2000);
  check(`${name}: the outline is on the element (${off?.toFixed(2)} px off)`, ok);
  return at;
};
const visit = async (id, ready = '*') => {
  await page.goto(`${SB}/?path=/story/${id}`);
  await preview.locator(`#storybook-root ${ready}`).first().waitFor();
  await tool.waitFor();
  await page.waitForTimeout(300);
};
/** Another story without a page load: the sidebar's own navigation. */
const switchTo = async (id) => {
  await page.evaluate((id) => {
    history.pushState({}, '', `?path=/story/${id}`);
    dispatchEvent(new PopStateEvent('popstate'));
  }, id);
  await page.waitForFunction(
    (id) => document.querySelector('#storybook-preview-iframe').contentWindow.location.href.includes(`id=${id}`),
    id,
  );
};
const startPicking = async () => {
  await tool.click();
  await layer.waitFor();
};

// --- On and off ----------------------------------------------------------------------------------------------
await visit(HEADER);
const before = await inStory(() => document.documentElement.outerHTML);
check('no layer until it is asked for', (await page.locator('[data-colab-story-commenting]').count()) === 0);
await page.locator('[role="tab"]').first().click();
await tool.click();
check('the tool turns picking on', await there(layer));
check('and shows the Comments panel', await there(panel));
check('the tool is pressed', (await tool.getAttribute('aria-checked')) === 'true');
await page.keyboard.press('Escape');
check('Escape, focus on the tool: off', await gone(layer));
await page.keyboard.press('c');
check('C, focus in the manager: on', await there(layer));
await page.keyboard.press('c');
check('C again: off', await gone(layer));
await panel.locator('[data-colab-new-comment]').click();
check('the panel’s button: on', await there(layer));
await page.keyboard.press('Escape');
check('Escape, focus in the panel: off', await gone(layer));
await preview.locator('#storybook-root h1').click();
check('the focus is in the story', await page.evaluate(() => document.activeElement?.tagName === 'IFRAME'));
await page.keyboard.press('c');
check('C, focus in the story: on', await there(layer));
await page.waitForTimeout(400);
check('and it stays on', (await layer.count()) === 1);
await page.keyboard.press('Escape');
check('Escape, focus in the story: off', await gone(layer));
await page.keyboard.press('c');
await layer.waitFor();
await page.keyboard.press('c');
check('C twice, focus in the story: off', await gone(layer));
// While picking, no key reaches the story, however it started. The story's listeners come first, so
// only keys that never get to the story go unheard.
await inStory(() => {
  window.__keys = [];
  for (const type of ['keydown', 'keypress', 'keyup', 'click', 'focusin', 'beforeinput'])
    window.addEventListener(type, (event) => window.__keys.push(`${event.type}:${event.key ?? ''}`), true);
});
const storyFocus = () =>
  page.evaluate(() =>
    document.activeElement?.id === 'storybook-preview-iframe'
      ? document.activeElement.contentDocument.activeElement?.textContent || 'body'
      : null,
  );
for (const end of ['Escape', 'c']) {
  await preview.locator('#storybook-root h1').click();
  await inStory(() =>
    [...document.querySelectorAll('#storybook-root button')].find((b) => /Log in/.test(b.textContent)).focus(),
  );
  await page.keyboard.press('c');
  check(`C on the story’s Log in button: on (then ${end})`, await there(layer));
  await page.waitForTimeout(300);
  await inStory(() => (window.__keys.length = 0));
  // The focus is on the layer's story button: Tab and Shift+Tab go round the story, and Space or Enter
  // there start a comment on the whole story.
  for (const key of ['ArrowDown', 'ArrowRight', 'a', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Tab'])
    await page.keyboard.press(key);
  check('Tab and Shift+Tab skip the story', await layer.evaluate((el) => document.activeElement === el));
  await page.keyboard.press(end === 'c' ? 'Space' : 'Enter');
  check('the story button opens the box', await there(text));
  await page.keyboard.press('Escape');
  await gone(box);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const heard = await inStory(() => window.__keys.join());
  check(`while picking, the story hears no keys (then ${end})`, heard === '', heard);
  check('and picking is still on', (await layer.count()) === 1);
  // The story takes the focus back itself.
  await inStory(() => {
    window.__keys.length = 0;
    [...document.querySelectorAll('#storybook-root button')].find((b) => /Sign up/.test(b.textContent)).focus();
  });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  const after = await inStory(() => window.__keys.filter((key) => !key.startsWith('focusin')).join());
  check('a story that takes the focus still hears no keys', after === '', after);
  await page.keyboard.press(end);
  check(`${end} ends picking`, await gone(layer));
  check(
    'and the focus is back on Log in in the story',
    await until(async () => (await storyFocus()) === 'Log in'),
    await storyFocus(),
  );
}
await page.locator('#storybook-explorer-searchfield').click();
await page.keyboard.type('c');
await page.waitForTimeout(300);
check('C while typing in the search: nothing', (await layer.count()) === 0);
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
// With the panel hidden.
await page.keyboard.press('Alt+a');
await gone(panel);
await tool.click();
check('with the panel hidden, it is shown', await there(panel));
await page.keyboard.press('Escape');

// --- Picking: the story is not touched ---------------------------------------------------------------------------
await inStory(() => {
  window.__events = [];
  for (const type of ['pointerdown', 'mousemove', 'click', 'focusin', 'keydown'])
    window.addEventListener(type, (event) => window.__events.push(event.type), true);
});
await startPicking();
await outlineIsOn('plain', 'button.storybook-button--primary');
check('the outline names it', (await hover.textContent()) === 'button “Sign up”', await hover.textContent());
await page.screenshot({ path: `${OUT}/story-start-picking-light.png` });
await page.mouse.down();
await page.mouse.up();
await text.waitFor();
check('the text box has the focus', await text.evaluate((el) => document.activeElement === el));
check('the story got no events', (await inStory(() => window.__events.join())) === '', await inStory(() => __events));
const during = await inStory(() => document.documentElement.outerHTML);
const root = (html) => /<div id="storybook-root">.*/s.exec(html)?.[0].split('<div id="storybook-docs"')[0];
check('and its DOM is as it was', root(before) === root(during));

// --- Several collections ------------------------------------------------------------------------------------------
const chooser = box.locator('select');
check(
  'the chooser has both collections',
  JSON.stringify(await chooser.locator('option').allTextContents()) === '["Collection","Second look"]',
);
await page.screenshot({ path: `${OUT}/story-start-several-light.png` });
await chooser.selectOption('second');
await text.fill('In the second one');
await text.press('ControlOrMeta+Enter');
check('the box closes once it is saved', await gone(box));
check('picking is off', await gone(layer));
const second = read(SECOND_FILE).threads;
check('it is in the chosen collection, once', second.length === 1 && readCollection().threads.length === 0);
check('tied to the first of the story’s items', second[0].anchor.itemId === 'first-header', second[0].anchor);
check('by the user, on the button', second[0].author === 'user' && second[0].anchor.target.name === 'Sign up');
check('with the click point', Math.abs(second[0].anchor.point?.u - 0.5) < 0.05, second[0].anchor.point);
check(
  'and the story’s title and file',
  second[0].anchor.target.title === 'Example/Header' && /Header\.stories/.test(second[0].anchor.target.importPath),
  second[0].anchor.target,
);
const row = panel.locator(`[data-colab-thread-row="${second[0].id}"]`);
check('it is listed and selected', await until(async () => (await row.getAttribute('aria-expanded')) === 'true'));
check('its row has the focus', await until(() => row.evaluate((el) => document.activeElement === el)));
await marksAre('its mark has number 1', ['1']);
await inStory(() => (window.__events.length = 0));
await preview.locator('#storybook-root button', { hasText: 'Log in' }).click();
check('the story takes clicks again', (await inStory(() => __events)).includes('click'));
await page.mouse.move(5, 5);
await page.screenshot({ path: `${OUT}/story-start-saved-light.png` });

await startPicking();
await marksAre('marks are gone while picking', []);
await outlineIsOn('a marked element', 'button.storybook-button--primary');
const signUp = await onPage('button.storybook-button--primary');
await page.mouse.click(signUp.x, signUp.y);
await text.waitFor();
check('the choice is remembered', (await chooser.inputValue()) === 'second');
await page.keyboard.press('Escape');
check('Escape in the empty box closes it', await gone(box));
check(
  'and the focus is back on the tool',
  await until(() => tool.evaluate((el) => document.activeElement === el)),
  await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)),
);
check('and picking goes on', (await layer.count()) === 1);
// The tool's tooltip, shown for the focus, takes the first Escape.
await page.keyboard.press('Escape');
const escapes = (await gone(layer, 1000)) ? 1 : (await page.keyboard.press('Escape'), 2);
check(`Escape on the tool ends it (${escapes} presses)`, await gone(layer));
// A cancelled comment gives the focus back to what started picking, else to the panel.
const focusIs = (locator) => until(() => locator.evaluate((el) => document.activeElement === el));
const newComment = panel.locator('[data-colab-new-comment]');
for (const [name, start, close, back] of [
  ['the tool, Cancel', () => tool.click(), () => box.locator('[data-colab-cancel="thread"]').click(), tool],
  ['New comment, Escape', () => newComment.click(), () => page.keyboard.press('Escape'), newComment],
  [
    'C, Cancel',
    async () => {
      await page.locator('body').evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('c');
    },
    () => box.locator('[data-colab-cancel="thread"]').click(),
    panel.locator('[data-colab-thread-list]'),
  ],
]) {
  await start();
  await layer.waitFor();
  check(`${name}: the panel says what to do`, await there(hint));
  await page.mouse.click(signUp.x, signUp.y);
  await text.waitFor();
  check(`${name}: not while the box is open`, await gone(hint));
  await close();
  await gone(box);
  check(`${name}: picking goes on`, (await layer.count()) === 1);
  check(`${name}: and the panel says so again`, await there(hint));
  check(`${name}: the focus goes back`, await focusIs(back));
  await tool.click();
  await gone(layer);
}
await marksAre('the marks are back', ['1']);
await page.reload();
await tool.waitFor();
await preview.locator('#storybook-root h1').waitFor();
await page.waitForTimeout(500);
await startPicking();
const heading = await onPage('h1');
await page.mouse.click(heading.x, heading.y);
await text.waitFor();
check('also after a reload', (await chooser.inputValue()) === 'second');

// --- A draft stays with its story -------------------------------------------------------------------------------------
await text.fill('About the heading');
await switchTo(BUTTON);
check('leaving the story closes the box', await gone(box));
check('and ends picking', await gone(layer));
await page.waitForTimeout(500);
check('its pin is not on the other story', (await page.locator('[data-colab-draft-pin]').count()) === 0);
check('nothing is offered there', (await panel.locator('[data-colab-kept-draft]').count()) === 0);
await switchTo(HEADER);
check('back: the draft is offered', await there(panel.locator('[data-colab-kept-draft]')));
check('its pin is on the story', await there(page.locator('[data-colab-draft-pin]')));
check('its box is closed', (await box.count()) === 0);
await page.screenshot({ path: `${OUT}/story-start-kept-draft-light.png` });
await panel.locator('[data-colab-kept-draft] button', { hasText: 'Continue' }).click();
check('Continue brings the text back', await until(async () => (await text.inputValue()) === 'About the heading'));
await preview.locator('#storybook-root button', { hasText: 'Log in' }).click();
check('a press in the story closes the box', await gone(box));
check('and keeps the draft', (await page.locator('[data-colab-draft-pin]').count()) === 1);
await page.locator('[data-colab-draft-pin]').click();
await text.waitFor();

// --- Saving: once, and failing ------------------------------------------------------------------------------------------
// The channel's answers are held back, so the save is in flight for as long as it takes to try again.
await page.evaluate(() => {
  const channel = window.__STORYBOOK_ADDONS_MANAGER?.getChannel?.() ?? window.__STORYBOOK_ADDONS_CHANNEL__;
  const emit = channel.emit.bind(channel);
  window.__requests = [];
  window.__answer = 'hold';
  channel.emit = (name, ...args) => {
    const body = name === 'addon-colab/collection-request' ? JSON.parse(args[0].payload) : null;
    if (!body || !/^add(Inbox)?Thread$/.test(body.op)) return emit(name, ...args);
    window.__requests.push(body.op);
    if (window.__answer === 'fail')
      return emit('addon-colab/collection-response', {
        id: args[0].id,
        payload: JSON.stringify({ success: false, code: 'INTERNAL', error: 'The disk is full' }),
      });
    window.__release = () => emit(name, ...args);
  };
});
await send.click();
await page.waitForTimeout(100);
check('while saving, Comment is off', await send.evaluate((b) => b.disabled || b.ariaDisabled === 'true'));
await text.press('ControlOrMeta+Enter');
await page.locator('[data-colab-draft-pin]').click();
await gone(box);
await page.locator('[data-colab-draft-pin]').click();
await text.waitFor();
await text.press('ControlOrMeta+Enter');
check('sending again, also from a reopened box, sends nothing', (await page.evaluate(() => __requests.length)) === 1);
await page.evaluate(() => window.__release());
check('once saved, the box closes', await gone(box));
check('one thread was added', read(SECOND_FILE).threads.length === 2, read(SECOND_FILE).threads.length);
await page.evaluate(() => (window.__answer = 'fail'));
await startPicking();
await page.mouse.click(heading.x, heading.y);
await text.fill('Will not save');
await send.click();
check('a failed save says so in the box', await there(box.locator('[data-colab-comment-error]')));
check('and keeps the text', (await text.inputValue()) === 'Will not save');
await page.screenshot({ path: `${OUT}/story-start-failed-light.png` });
// A save the dev server does not confirm in time, and makes later.
await page.evaluate(() => {
  window.__answer = 'hold';
  window.__requests.length = 0;
});
const threadsBefore = read(SECOND_FILE).threads.length;
await send.click();
check(
  'a timed-out save says it may still be saved',
  await until(async () => /may still be saved/.test(await box.textContent()), 8000),
);
check('and Comment stays off', await send.evaluate((b) => b.disabled || b.ariaDisabled === 'true'));
await text.press('ControlOrMeta+Enter');
check('so it cannot be sent twice', (await page.evaluate(() => __requests.length)) === 1);
// The box closes when the save lands, so an edit made now would be lost: the text cannot be changed.
await text.press('End');
await page.keyboard.type(' PLUS MORE WORDS');
check('its text cannot be changed', (await text.inputValue()) === 'Will not save', await text.inputValue());
check('and says so', /cannot be changed/.test(await box.textContent()));
await page.evaluate(() => window.__release());
check('when it is saved after all, the box closes', await gone(box));
check('once', read(SECOND_FILE).threads.length === threadsBefore + 1, read(SECOND_FILE).threads.length);
const late = read(SECOND_FILE).threads.at(-1);
check('with the text it showed', late.body === 'Will not save', late.body);
check(
  'and its thread is selected',
  await until(
    async () => (await panel.locator(`[data-colab-thread-row="${late.id}"]`).getAttribute('aria-expanded')) === 'true',
  ),
);
await page.keyboard.press('Escape');

// A press right after picking starts on a story that is still loading lands on the layer's cover, not the story.
const early = [];
await page.evaluate(() => {
  const t0 = performance.now();
  const log = (window.__tl = []);
  const at = () => Math.round(performance.now() - t0);
  const toolState = () => document.querySelector('[data-colab-comment-tool]')?.getAttribute('aria-checked');
  const keep = () => document.querySelectorAll('[data-colab-story-keep-out]').length;
  for (const phase of [true, false])
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      log.push([at(), phase ? 'esc-capture' : 'esc-bubble', e.defaultPrevented, toolState(), keep(), document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName]);
      if (!phase) setTimeout(() => log.push([at(), 'esc-after', toolState(), keep()]), 50);
    }, phase);
  for (const name of ['stopPropagation', 'stopImmediatePropagation', 'preventDefault']) {
    const orig = Event.prototype[name];
    Event.prototype[name] = function (...args) {
      if (this.type === 'keydown' && this.key === 'Escape')
        log.push([at(), name, this.eventPhase, this.currentTarget?.nodeName ?? String(this.currentTarget), (new Error().stack || '').split('\n').slice(2, 6).join(' | ')]);
      return orig.apply(this, args);
    };
  }
  for (const phase of [true, false])
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') log.push([at(), phase ? 'doc-capture' : 'doc-bubble', e.defaultPrevented, toolState()]);
    }, phase);
  new MutationObserver(() => log.push([at(), 'mut', toolState(), keep()])).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked', 'data-colab-story-keep-out'] });
});
for (const id of [BUTTON, HEADER, BUTTON]) {
  await page.evaluate((id) => window.__tl.push(['iter', id]), id);
  await page.evaluate(() => {
    const win = document.querySelector('#storybook-preview-iframe').contentWindow;
    if (!win.__presses) {
      win.__presses = { n: 0 };
      for (const type of ['pointerdown', 'click']) win.addEventListener(type, () => win.__presses.n++, true);
    }
    win.__presses.n = 0;
  });
  await switchTo(id);
  await tool.click();
  const frame = await page.locator('#storybook-preview-iframe').boundingBox();
  await page.mouse.click(frame.x + frame.width / 2, frame.y + 40);
  early.push(
    await page.evaluate(() => {
      const iframe = document.querySelector('#storybook-preview-iframe');
      return { presses: iframe.contentWindow.__presses.n, focusIn: document.activeElement === iframe };
    }),
  );
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__tl.push(['after-esc-1', document.querySelector('[data-colab-comment-tool]')?.getAttribute('aria-checked'), document.querySelectorAll('[data-colab-popover]').length]));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__tl.push(['after-esc-2+300', document.querySelector('[data-colab-comment-tool]')?.getAttribute('aria-checked'), document.querySelectorAll('[data-colab-popover]').length]));
}
check(
  'a press before a new story renders reaches neither it nor its focus',
  early.every(({ presses, focusIn }) => presses === 0 && !focusIn),
  JSON.stringify(early),
);
console.log('DEBUG timeline', JSON.stringify(await page.evaluate(() => { const seen = new Set(); return window.__tl.filter((e) => { const k = e.slice(1).join(); if (e[1]==='mut' && seen.has(k)) return false; seen.add(k); return true; }); })));
console.log('DEBUG keep-out count', await page.locator('[data-colab-story-keep-out]').count(), 'active', await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 200)));
await page.waitForTimeout(2000);
console.log('DEBUG keep-out count after 2s', await page.locator('[data-colab-story-keep-out]').count());
check('picking is off after', (await page.locator('[data-colab-story-keep-out]').count()) === 0);

// --- One collection, zoom, viewport, scrolling ----------------------------------------------------------------------------
await visit(INNER, 'li');
await startPicking();
await outlineIsOn('in a scroll box', 'li:nth-of-type(2) button');
await preview.locator('[data-testid="inbox-list"]').evaluate((el) => (el.scrollTop = 200));
await outlineIsOn('the box scrolled', 'li:nth-of-type(7) button');
// Row 10 is under the footer, hidden by the box's edge: what is picked there is what shows.
await page.mouse.move(5, 5);
const hidden = await onPage('li:nth-of-type(10) button');
await page.mouse.move(hidden.x, hidden.y);
await page.waitForTimeout(200);
check('a row hidden by the box is not picked', !/message 10/.test((await hover.textContent()) ?? ''));
const list = await onPage('[data-testid="inbox-list"]');
await page.mouse.move(list.x, list.y);
await page.mouse.wheel(0, 120);
check(
  'the wheel scrolls the box under the pointer',
  await until(async () => (await preview.locator('[data-testid="inbox-list"]').evaluate((el) => el.scrollTop)) > 200),
  await preview.locator('[data-testid="inbox-list"]').evaluate((el) => el.scrollTop),
);
await page.keyboard.press('Escape');

await visit(TALL, 'li');
await inStory(() => window.scrollTo(0, 600));
await startPicking();
await outlineIsOn('the story scrolled', 'li:nth-of-type(18) button');
await page.keyboard.press('Escape');
for (const [name, key, times] of [
  ['zoomed in', 'Alt+Equal', 2],
  ['zoomed out', 'Alt+Minus', 4],
]) {
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
  await page.waitForTimeout(400);
  await startPicking();
  const { scale } = await outlineIsOn(name, 'li:nth-of-type(16) button');
  check(`${name}: the story is at ${scale}`, Math.abs(scale - 1) > 0.1);
  await page.keyboard.press('Escape');
}
await visit(`${HEADER}&globals=viewport.value:mobile1`);
await startPicking();
const width = await page.evaluate(() => document.querySelector('#storybook-preview-iframe').offsetWidth);
check(`a toolbar viewport is on (${width} px)`, width < 500);
await outlineIsOn('in a viewport', 'button.storybook-button--primary');
await page.screenshot({ path: `${OUT}/story-start-viewport-light.png` });
await page.keyboard.press('Escape');

// Another addon's highlight with a menu lies over its element.
await visit(BUTTON, 'button');
await page.evaluate(() =>
  (window.__STORYBOOK_ADDONS_MANAGER?.getChannel?.() ?? window.__STORYBOOK_ADDONS_CHANNEL__).emit(
    'storybook/highlight/add',
    { id: 'other', selectors: ['button'], menu: [[{ id: 'x', title: 'Other' }]] },
  ),
);
await until(() => inStory(() => !!document.querySelector('#storybook-highlights-root > div[popover]')));
await startPicking();
const button = await outlineIsOn('under another addon’s highlight', 'button');
await page.mouse.click(button.x + 8, button.y + 4);
await text.waitFor();
check('one collection: no chooser', (await chooser.count()) === 0);
check('the box says where it goes', /Saves to Collection/.test(await box.textContent()));
await page.screenshot({ path: `${OUT}/story-start-one-light.png` });
await text.fill('From the story page');
await send.click();
await gone(box);

// Empty space in the story's padding, above the button: the whole story, with the point.
await startPicking();
const beside = { x: button.left + 300, y: button.top - 8 * button.scale };
await page.mouse.move(beside.x, beside.y);
check('empty space outlines the story', await until(async () => (await hover.getAttribute('data-kind')) === 'story'));
await page.mouse.click(beside.x, beside.y);
await text.fill('About all of it');
await send.click();
await gone(box);
// Below the story, where a canvas frame (the story's height) has nothing: no point, as from the keyboard there.
await startPicking();
const below = { x: button.left + 300, y: button.top + 200 };
await page.mouse.move(below.x, below.y);
await until(async () => (await hover.getAttribute('data-kind')) === 'story');
await page.mouse.click(below.x, below.y);
await text.fill('About all of it, from below');
await send.click();
await gone(box);
const [fromStory, whole, wholeBelow] = readCollection().threads;
check(
  'a story anchor with the click point',
  whole?.anchor.type === 'story' &&
    whole.anchor.storyId === BUTTON &&
    whole.anchor.x > 300 &&
    whole.anchor.y > 0 &&
    whole.anchor.y < 16,
  whole?.anchor,
);
check(
  'below the story: a story anchor without a point',
  wholeBelow?.anchor.type === 'story' && wholeBelow.anchor.x === undefined && wholeBelow.anchor.y === undefined,
  wholeBelow?.anchor,
);

// --- The same thread on the canvas, and one started there --------------------------------------------------------------------
const canvasPage = await context.newPage();
await canvasPage.goto(COLLECTION_URL);
const canvas = canvasPage.frameLocator('#storybook-preview-iframe');
await canvas.locator('[data-colab-comments-toggle]').click();
// At 100%, so there is room on the button next to the pin.
await canvas.locator('[data-colab-canvas]').press('0');
await canvasPage.waitForTimeout(500);
await showItem(canvasPage, `item-${BUTTON}`);
const pin = () => elementPinCheck(canvasPage, fromStory.id, `item-${BUTTON}`, { selector: '.storybook-button' });
await until(async () => (await pin()).ok, 10000);
check('on the canvas, its pin is on the same element and point', (await pin()).ok, await pin());
check('and so is the saved point', Math.abs(fromStory.anchor.point.u - (button.width / 2 + 8) / button.width) < 0.02);
for (const [name, thread] of [
  ['the padding', whole],
  ['below', wholeBelow],
]) {
  const storyPin = canvas.locator(`[data-colab-comment-layer="item-${BUTTON}"] [data-colab-pin="${thread.id}"]`);
  check(
    `on the canvas, the whole-story pin from ${name} is shown in its frame`,
    await until(async () => (await storyPin.getAttribute('data-state')) === 'attached'),
    await storyPin.getAttribute('data-state').catch(() => 'missing'),
  );
}
const target = (await pin()).element;
const { thread: fromCanvas } = await startThread(
  canvasPage,
  { x: target.left + 10, y: target.bottom - 6 },
  'From the canvas',
);
check(
  'a thread started on the canvas is on the story page',
  await there(panel.locator(`[data-colab-thread-row="${fromCanvas.id}"]`), 2000),
);
check('with the same target', JSON.stringify(fromCanvas.anchor.target) === JSON.stringify(fromStory.anchor.target), [
  fromCanvas.anchor.target,
  fromStory.anchor.target,
]);
await marksAre('both share the element’s mark', ['1+']);
await canvasPage.close();

// --- No collection: the Inbox -------------------------------------------------------------------------------------------------
await visit(LARGE, 'button');
await startPicking();
const large = await onPage('button');
await page.mouse.click(large.x, large.y);
await text.waitFor();
check('no collection: the box says it goes to Inbox', /goes to Inbox/.test(await box.textContent()));
await page.screenshot({ path: `${OUT}/story-start-none-light.png` });
await text.fill('Never sent');
await box.locator('[data-colab-cancel="thread"]').click();
await gone(box);
await settle(400);
check('a cancelled comment creates nothing', !existsSync(INBOX_FILE));
await page.mouse.click(large.x, large.y);
await text.fill('First for the Inbox');
await send.click();
const note = panel.locator('[data-colab-comment-saved]');
check('it says “Saved to Inbox”', (await there(note)) && /Saved to Inbox/.test(await note.textContent()));
await marksAre('and the thread has its mark', ['1']);
await page.screenshot({ path: `${OUT}/story-start-inbox-light.png` });
const inbox = read(INBOX_FILE);
check(
  'the Inbox has the story and the thread',
  inbox.items.length === 1 && inbox.items[0].storyId === LARGE && inbox.threads[0].anchor.itemId === inbox.items[0].id,
  inbox,
);
await switchTo(SECONDARY);
await preview.locator('#storybook-root button.storybook-button--secondary').waitFor();
await page.waitForTimeout(400);
check('the note stays with its story', (await note.count()) === 0);
await startPicking();
const secondary = await onPage('button');
await page.mouse.click(secondary.x, secondary.y);
await text.fill('Second for the Inbox');
await send.click();
await there(note);
check(
  'a second story uses the same Inbox',
  read(INBOX_FILE).items.length === 2 && read(INBOX_FILE).threads.length === 2,
);
await note.locator('button', { hasText: 'Open Inbox' }).click();
check(
  'the link opens the thread in the Inbox',
  await there(
    preview.locator(
      `[data-colab-thread-sidebar] [data-colab-thread-row="${read(INBOX_FILE).threads[1].id}"][aria-expanded="true"]`,
    ),
    20000,
  ),
);
check('a collection page has no Comment tool', (await tool.count()) === 0);
await page.goto(`${SB}/?path=/docs/example-button--docs`);
await page.waitForTimeout(1500);
check('nor has a docs page', (await tool.count()) === 0);
await page.keyboard.press('c');
await page.waitForTimeout(200);
check('and C does nothing there', (await page.locator('[data-colab-story-commenting]').count()) === 0);
check('no page errors', errors.length === 0, errors);
await browser.close();

// --- Dark ------------------------------------------------------------------------------------------------------------------------
const dark = await launch({ dpr: 2, width: 1400, height: 900, colorScheme: 'dark' });
const shoot = async (name, storyId, selector, body) => {
  const p = dark.page;
  await p.goto(`${SB}/?path=/story/${storyId}&globals=theme:dark;backgrounds.value:dark`);
  const element = p.frameLocator('#storybook-preview-iframe').locator(`#storybook-root ${selector}`).first();
  await element.waitFor();
  await p.waitForTimeout(800);
  await p.locator('[data-colab-comment-tool]').click();
  await p.locator('[data-colab-comment-surface]').waitFor();
  const at = await element.boundingBox();
  await p.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await p.locator('[data-colab-hover]').waitFor();
  if (!name) return p.screenshot({ path: `${OUT}/story-start-picking-dark.png` });
  await p.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await p.locator('[data-colab-draft] textarea').waitFor();
  if (!body) return p.screenshot({ path: `${OUT}/story-start-${name}-dark.png` });
  await p.locator('[data-colab-draft] textarea').fill(body);
  await p.locator('[data-colab-submit="thread"]').click();
  await p.locator('[data-colab-comment-saved]').waitFor();
  await p.mouse.move(5, 5);
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/story-start-${name}-dark.png` });
};
await shoot('', HEADER, 'button.storybook-button--primary');
await shoot('several', HEADER, 'button.storybook-button--primary');
await shoot('one', BUTTON, 'button');
await shoot('none', 'example-button--small', 'button');
await shoot('saved', HEADER, 'h1', 'The wordmark looks small next to the buttons.');
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
rmSync(INBOX_FILE, { force: true });
rmSync(SECOND_FILE, { force: true });
done();
