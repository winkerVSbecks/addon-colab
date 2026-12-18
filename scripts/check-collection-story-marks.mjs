// The marks on a story for its threads (src/manager/story-marks.ts), drawn with Storybook's highlight API:
// - marks appear on the threads' elements while the Comments panel shows, in light and dark;
// - a mark's menu opens its thread; a thread chosen in the panel scrolls to its element and stands out;
// - a mark follows its element: moved by a neighbour, scrolled (page and inner box), resized, zoomed;
// - an element scrolled out of a box inside the story has no mark, and what is drawn there keeps its clicks;
// - the number in the list has the colour of the mark, also when Storybook and the story differ in theme;
// - the number shows in full on an element at the top or right edge of the story;
// - a thread whose element goes (hot reload, args) loses its mark and is listed as not found;
// - the switch, another panel, a hidden panel, another story and a docs page give the story its clicks back,
//   and leave other addons' highlights alone;
// - switching stories never marks one story with another's threads.
// Writes screenshots to $OUT. Run with `pnpm check:browser story-marks`.
import { readFileSync, writeFileSync } from 'node:fs';

import { check, done, launch, SB } from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const HEADER = 'example-header--logged-out';
const PAGE = 'example-page--logged-out';
const BUTTON = 'example-button--primary';
const HOT = 'checks-comment-targets--hot-label';
const INBOX = 'checks-comment-targets--inner-scroll';
const index = await (await fetch(`${SB}/index.json`)).json();
for (const id of [HEADER, PAGE, BUTTON, HOT, INBOX]) if (!index.entries[id]) throw new Error(`No story ${id}`);

let minute = 0;
const thread = (id, storyId, selector, tag, name, role) => ({
  id,
  author: 'user',
  body: `About ${name}`,
  status: 'open',
  anchor: {
    type: 'element',
    itemId: `item-${storyId}`,
    target: {
      storyId,
      title: index.entries[storyId].title,
      importPath: index.entries[storyId].importPath,
      selector,
      html: `<${tag}>${name}</${tag}>`,
      text: name,
      ...(role ? { role, name } : {}),
    },
  },
  createdAt: new Date(Date.UTC(2026, 11, 1, 9, minute++)).toISOString(),
  replies: [],
});
const items = [HEADER, PAGE, BUTTON, HOT, INBOX].map((storyId, i) => ({
  id: `item-${storyId}`,
  storyId,
  position: { x: i * 2000, y: 0 },
}));
await writeCommentCollection({
  items,
  threads: [
    thread('acme', HEADER, 'h1', 'h1', 'Acme', 'heading'),
    thread('signup', HEADER, 'button.storybook-button--primary', 'button', 'Sign up', 'button'),
    thread('signup-2', HEADER, 'button.storybook-button--primary', 'button', 'Sign up', 'button'),
    thread('gone', HEADER, 'button.nope', 'button', 'Log out', 'button'),
    { ...thread('whole', HEADER, '', '', ''), anchor: { type: 'story', itemId: `item-${HEADER}`, storyId: HEADER } },
    // Its saved selector matches nothing any more; it is found by name.
    thread('heading', PAGE, 'section > h3', 'h2', 'Pages in Storybook', 'heading'),
    thread('tip', PAGE, 'span.tip', 'span', 'Tip'),
    thread('button', BUTTON, 'button', 'button', 'Button', 'button'),
    thread('hot', HOT, 'button', 'button', 'Save draft', 'button'),
    thread('message', INBOX, 'li:nth-of-type(3) button', 'button', 'Reply to message 3', 'button'),
    thread('message-10', INBOX, 'li:nth-of-type(10) button', 'button', 'Reply to message 10', 'button'),
  ],
});

const { browser, page, errors } = await launch({ dpr: 2, width: 1400, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const panel = page.locator('[data-colab-comments-panel]');
const row = (id) => panel.locator(`[data-colab-thread-row="${id}"]`);
const tab = (name) => page.getByRole('tab', { name });
const inStory = (fn, arg) => preview.locator('body').evaluate(fn, arg);

/** The highlight boxes as drawn, with how far each is from the element in `selectors` it is nearest to. */
const boxes = () =>
  inStory(() =>
    [...document.querySelectorAll('#storybook-highlights-root > div[popover]:not(#storybook-highlights-menu)')].map(
      (el) => {
        const r = el.getBoundingClientRect();
        return {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          mark: el.style.borderImageSource.includes('svg'),
          label: />([^<>]+)<\/text>/.exec(decodeURIComponent(el.style.borderImageSource))?.[1],
        };
      },
    ),
  );
const off = async (selector) => {
  const all = await boxes();
  const want = await inStory((_, s) => {
    const r = document.querySelector(`#storybook-root ${s}`).getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }, selector);
  return Math.min(
    ...all.map((box) => Math.max(...['left', 'top', 'width', 'height'].map((k) => Math.abs(box[k] - want[k])))),
    9999,
  );
};
/** Polls until `test` is true; returns whether it was within `timeout`. */
const until = async (test, timeout = 5000) => {
  const end = Date.now() + timeout;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > end) return false;
    await page.waitForTimeout(30);
  }
};
const marksAre = async (name, count, timeout) =>
  check(
    name,
    await until(async () => (await boxes()).filter(({ mark }) => mark).length === count, timeout),
    await boxes(),
  );
const follows = async (name, selector) =>
  check(name, await until(async () => (await off(selector)) < 1, 2000), await off(selector));
const open = async (id) => {
  await page.goto(`${SB}/?path=/story/${id}`);
  await tab(/^Comments/).click();
  await panel.locator('[data-colab-thread-row]').first().waitFor();
};

// --- Marks appear, and the list says which is which ---------------------------------------------------------
await open(HEADER);
await marksAre('one mark per element, none for a whole-story or missing thread', 2);
await follows('a mark is on the heading', 'h1');
await follows('a mark is on Sign up', 'button.storybook-button--primary');
const labels = (await boxes()).map(({ label }) => label).sort();
check('marks are numbered, with a + where threads share one', labels.join() === '1,2+', labels);
check(
  'the list shows the same numbers',
  (await panel.locator('[data-colab-mark-number]').allTextContents()).join() === '1,2,3',
);
check('a thread without its element says so', (await row('gone').textContent()).includes('Not found on this page'));
check('a whole-story thread does not', !(await row('whole').textContent()).includes('Not found'));
await page.screenshot({ path: `${OUT}/story-marks-light.png` });

// --- From a mark to its thread --------------------------------------------------------------------------------
await preview.locator('body').evaluate(() => {
  window.__clicks = 0;
  document.querySelector('#storybook-root').addEventListener('click', () => window.__clicks++);
});
const pressOn = async (selector) => {
  const b = await preview.locator(`#storybook-root ${selector}`).boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
};
const menu = preview.locator('#storybook-highlights-menu');
await pressOn('button.storybook-button--primary');
await menu.getByRole('button', { name: 'Open thread 3' }).waitFor();
await page.screenshot({ path: `${OUT}/story-marks-menu.png` });
await menu.getByRole('button', { name: 'Open thread 3' }).click();
check(
  'the menu opens the right thread',
  await until(async () => (await row('signup-2').getAttribute('aria-expanded')) === 'true'),
);
check('and only that one', (await panel.locator('[aria-expanded="true"][data-colab-thread-row]').count()) === 1);
check('and closes', await until(async () => !(await menu.isVisible())));
check('its mark shows its number', await until(async () => (await boxes()).some(({ label }) => label === '3+')));

// --- Following the element ------------------------------------------------------------------------------------
const before = await preview.locator('#storybook-root h1').boundingBox();
await inStory(() => document.querySelector('#storybook-root svg').setAttribute('width', '120'));
check(
  'the heading moved by 88px and kept its size',
  Math.round((await preview.locator('#storybook-root h1').boundingBox()).x - before.x) === 88,
);
await follows('a neighbour grows: the mark follows', 'h1');
await inStory(
  () => (document.querySelector('#storybook-root h1').style.cssText = 'transition: margin 600ms; margin-left: 60px'),
);
await page.waitForTimeout(700);
await follows('after a CSS transition the mark is on the element', 'h1');
await page.setViewportSize({ width: 1000, height: 900 });
await follows('window resized: the mark follows', 'button.storybook-button--primary');
await page.setViewportSize({ width: 1400, height: 900 });

/** How many px of the pin with `label` are outside the story; its outline is 1px of that. */
const cutOff = (label) =>
  inStory((_, label) => {
    const el = [...document.querySelectorAll('#storybook-highlights-root > div[popover]')].find((box) =>
      decodeURIComponent(box.style.borderImageSource).includes(`>${label}</text>`),
    );
    const svg = decodeURIComponent(el.style.borderImageSource);
    const read = (pattern) => Number(pattern.exec(svg)[1]);
    const [size, cx, cy, r] = [/svg" width="([\d.]+)"/, /cx="([\d.]+)"/, /cy="([\d.]+)"/, / r="([\d.]+)"/].map(read);
    const sides = (value) => {
      const [top, right = top, bottom = top, left = right] = value.split(' ').map(parseFloat);
      return { top, right, bottom, left };
    };
    const out = sides(el.style.borderImageOutset);
    const slice = sides(el.style.borderImageWidth);
    const box = el.getBoundingClientRect();
    // The browser shrinks the corners of a box too small for them.
    const shrink = Math.min(
      1,
      (box.width + out.left + out.right) / (slice.left + slice.right),
      (box.height + out.top + out.bottom) / (slice.top + slice.bottom),
    );
    const right = box.right + out.right - (size - cx - r - 1) * shrink;
    const top = box.top - out.top + (cy - r - 1) * shrink;
    return Math.max(0, right - document.documentElement.clientWidth, -top);
  }, label);
const edges = async (theme) => {
  for (const [where, css] of [
    ['top', 'top: 0; left: 200px'],
    ['right', 'top: 120px; right: 0'],
    ['top and right', 'top: 0; right: 0'],
    ['top, the full width', 'top: 0; left: 0; right: 0; padding: 12px'],
  ]) {
    await inStory(
      (_, css) => (document.querySelector('#storybook-root h1').style.cssText = `position: fixed; margin: 0; ${css}`),
      css,
    );
    await follows(`${theme}, at the ${where}: the mark follows`, 'h1');
    // Storybook moves the box itself; the pin changes sides with the update after that.
    check(
      `${theme}, at the ${where}: the number shows in full`,
      await until(async () => (await cutOff('1')) < 0.5, 2000),
      await cutOff('1'),
    );
    await page.screenshot({ path: `${OUT}/story-marks-edge-${theme}-${where.replace(/\W+/g, '-')}.png` });
  }
  await inStory(() => (document.querySelector('#storybook-root h1').style.cssText = ''));
};
await edges('light');

// What React's hot reload does: the text changes with no render announced.
const rename = (text) =>
  inStory((_, text) => (document.querySelector('#storybook-root h1').firstChild.nodeValue = text), text);
await rename('Acme Inc');
await marksAre('renamed without a render: its mark goes', 1);
await rename('Acme');
await marksAre('named back: the mark returns', 2);

// --- Giving the story its clicks back -------------------------------------------------------------------------
const clicksReach = async (name, expected) => {
  await inStory(() => (window.__clicks = 0));
  await pressOn('button.storybook-button--primary');
  await page.waitForTimeout(100);
  check(name, (await inStory(() => window.__clicks)) === expected, await inStory(() => window.__clicks));
};
await clicksReach('a marked element takes no clicks (known cost)', 0);
await page.keyboard.press('Escape');
const channel = (event, arg) =>
  inStory((_, [event, arg]) => window.__STORYBOOK_ADDONS_CHANNEL__.emit(event, arg), [event, arg]);
await channel('storybook/highlight/add', { id: 'other-addon', selectors: ['#storybook-root svg'] });
await until(async () => (await boxes()).length === 3);
const toggle = panel.getByRole('switch', { name: 'Show marks' });
await toggle.click();
await marksAre('switch off: no marks', 0);
check('another addon’s highlight stays', (await boxes()).length === 1, await boxes());
await clicksReach('switch off: the element takes clicks', 1);
await toggle.click();
await marksAre('switch on: the marks are back', 2);
await tab(/^Controls/).click();
await marksAre('another panel: no marks', 0);
check('another addon’s highlight stays', (await boxes()).length === 1);
await clicksReach('another panel: the element takes clicks', 1);
await tab(/^Comments/).click();
await marksAre('back on Comments: marks', 2);
await page.locator('body').press('Alt+a');
await marksAre('panel hidden with its shortcut: no marks', 0);
await page.locator('body').press('Alt+a');
await marksAre('panel shown again: marks', 2);
await channel('storybook/highlight/reset');
await marksAre('marks come back after another addon resets every highlight', 2);

// --- From the list to the element ------------------------------------------------------------------------------
await page.setViewportSize({ width: 1400, height: 520 });
await open(PAGE);
await marksAre('Page: a drifted selector is found by name, and a plain span', 2);
await row('tip').click();
const inView = () =>
  inStory(() => {
    const r = document.querySelector('.tip').getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  });
check('choosing a thread scrolls to its element', await until(inView));
await follows('scrolled: the mark is on the element', '.tip');
const look = async (label) =>
  await inStory((_, label) => {
    const box = [...document.querySelectorAll('#storybook-highlights-root > div[popover]')].find((el) =>
      decodeURIComponent(el.style.borderImageSource).includes(`>${label}</text>`),
    );
    return box?.style.backgroundColor;
  }, label);
check('the chosen mark stands out', (await look('2')) !== 'transparent' && (await look('1')) === 'transparent', [
  await look('1'),
  await look('2'),
]);
await page.screenshot({ path: `${OUT}/story-marks-chosen.png` });
await page.setViewportSize({ width: 1400, height: 900 });

await open(INBOX);
await marksAre('a scroll box in a story: a mark on the message in view, none on the one below', 1);
await follows('and it is on that message', 'li:nth-of-type(3) button');
check(
  'the message scrolled out of the box is still found',
  (await row('message-10').locator('[data-colab-mark-number]').count()) === 1 &&
    !(await row('message-10').textContent()).includes('Not found'),
  await row('message-10').textContent(),
);
await inStory(() => document.querySelector('[data-testid="inbox-list"]').scrollBy(0, 30));
await follows('the inner box scrolls: the mark follows', 'li:nth-of-type(3) button');
/** Scrolls the box so that the top of message 10's button is `y` px below the top of `selector`. */
const putMessage10 = (selector, edge, y) =>
  inStory(
    (_, [selector, edge, y]) => {
      const list = document.querySelector('[data-testid="inbox-list"]');
      const top = list.querySelector('li:nth-of-type(10) button').getBoundingClientRect().top;
      list.scrollTop += top - document.querySelector(selector).getBoundingClientRect()[edge] - y;
    },
    [selector, edge, y],
  );
await putMessage10('#storybook-root p', 'top', 0);
await marksAre('a marked message behind the footer has no mark', 0);
await inStory(() => {
  window.__clicks = 0;
  document.querySelector('#storybook-root p').addEventListener('click', () => window.__clicks++);
});
const footer = await preview.locator('#storybook-root p').boundingBox();
await page.mouse.click(footer.x + 120, footer.y + footer.height / 2);
await page.waitForTimeout(200);
check('the footer takes its clicks', (await inStory(() => window.__clicks)) === 1);
check('and no menu opens', !(await menu.isVisible()));
await page.screenshot({ path: `${OUT}/story-marks-scrolled-out.png` });
await putMessage10('[data-testid="inbox-list"]', 'bottom', -12);
await marksAre('partly in view: its mark is there', 1);
await follows('on its element', 'li:nth-of-type(10) button');
await inStory(() => document.querySelector('[data-testid="inbox-list"]').scrollTo(0, 0));
await follows('scrolled back: the other message has its mark', 'li:nth-of-type(3) button');
await row('message-10').click();
// Storybook flashes an outline of its own on the element it scrolls to, which is not the mark.
const markLabels = async () => (await boxes()).flatMap(({ mark, label }) => (mark ? [label] : [])).join();
check(
  'choosing a scrolled-out message brings its mark back',
  await until(async () => (await markLabels()) === '2'),
  await markLabels(),
);
await follows('on its element', 'li:nth-of-type(10) button');
check(
  'inside the box',
  await until(() =>
    inStory(() => {
      const r = document.querySelector('li:nth-of-type(10) button').getBoundingClientRect();
      const box = document.querySelector('[data-testid="inbox-list"]').getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom;
    }),
  ),
);
await page.screenshot({ path: `${OUT}/story-marks-scrolled-in.png` });

// --- Losing the element ------------------------------------------------------------------------------------------
await open(HOT);
await marksAre('hot reload story: mark', 1);
const file = new URL('./fixtures/CommentTargets.stories.tsx', import.meta.url);
const source = readFileSync(file, 'utf8');
try {
  writeFileSync(file, source.replace("const HOT_LABEL = 'Save draft'", "const HOT_LABEL = 'Publish'"));
  await preview.getByRole('button', { name: 'Publish' }).waitFor();
  await marksAre('hot reload renames the element: its mark goes', 0);
  check(
    'and the thread is listed as not found',
    await until(async () => (await row('hot').textContent()).includes('Not found')),
  );
} finally {
  writeFileSync(file, source);
}
await marksAre('renamed back: the mark returns', 1);

await open(BUTTON);
await marksAre('Button: mark', 1);
await channel('updateStoryArgs', { storyId: BUTTON, updatedArgs: { label: 'Buy' } });
await marksAre('an arg renames the button: no mark', 0);
await channel('resetStoryArgs', { storyId: BUTTON });
await marksAre('args reset: mark', 1);
await channel('updateStoryArgs', { storyId: BUTTON, updatedArgs: { size: 'small' } });
await page.waitForTimeout(600);
await marksAre('an arg resizes it: mark', 1);
await follows('and the mark has the new size', 'button');

// --- Dark story, then zoom -----------------------------------------------------------------------------------------
await page.goto(`${SB}/?path=/story/${HEADER}&globals=theme:dark`);
await row('acme').waitFor();
await marksAre('dark: marks', 2);
await edges('dark');
// Storybook's toolbar zoom scales the iframe, so a box in the story's pixels stays true.
await page.getByRole('switch', { name: 'Change zoom level' }).click();
await page.getByRole('button', { name: 'Zoom to 200%' }).click();
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
const zoom = await page.evaluate(() => {
  const iframe = document.querySelector('#storybook-preview-iframe');
  return iframe.getBoundingClientRect().width / iframe.offsetWidth;
});
check('zoomed to 200%', zoom === 2, zoom);
await follows('zoomed: the mark is on the element', 'h1');

// --- Switching stories ---------------------------------------------------------------------------------------------
await open(HEADER);
await page.locator('[data-item-id="example-button"]').click();
await page.locator(`[data-item-id="${BUTTON}"]`).click();
await marksAre('switched to Button: its mark', 1);
await page.evaluate(() => {
  // What the manager sends, with the story its sidebar has selected and what the preview shows at that moment.
  const sent = (window.__sentMarks = []);
  const channel = window.__STORYBOOK_ADDONS_CHANNEL__ ?? window.__STORYBOOK_ADDONS_MANAGER?.getChannel();
  window.__hasChannel = !!channel;
  channel?.on('storybook/highlight/add', ({ id, selectors }) => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    sent.push({
      id,
      story: document.querySelector('[data-item-id][data-selected="true"]')?.getAttribute('data-item-id'),
      on: doc.querySelector(selectors[0])?.textContent,
    });
  });
});
check('the manager’s channel can be read', await page.evaluate(() => window.__hasChannel));
const ON = {
  'colab-thread-button': [BUTTON, 'Button'],
  'colab-thread-acme': [HEADER, 'Acme'],
  'colab-thread-signup': [HEADER, 'Sign up'],
};
for (let i = 0; i < 20; i++) {
  const id = i % 2 ? BUTTON : HEADER;
  await page.locator(`[data-item-id="${id}"]`).click();
  await page.waitForTimeout([0, 60, 400, 150][i % 4]);
}
await marksAre('after 20 quick switches: the last story’s mark', 1);
await follows('on its element', 'button');
const sent = await page.evaluate(() => window.__sentMarks);
const wrong = sent.filter(({ id, story, on }) => ON[id]?.[0] !== story || ON[id]?.[1] !== on);
check(
  `no mark was sent for the wrong story or element (${sent.length} sent)`,
  sent.length > 5 && wrong.length === 0,
  wrong,
);

await page.goto(`${SB}/?path=/docs/example-button--docs`);
await preview.locator('#storybook-docs h1').waitFor();
await page.waitForTimeout(800);
check('a docs page has no marks', (await boxes()).length === 0, await boxes());
check('no page errors', errors.length === 0, errors);
/** The fill of the pins in the story, and the background of the numbers in the list. */
const colours = async ({ page }) => {
  const hex = (rgb) =>
    `#${rgb
      .match(/\d+/g)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')}`;
  const pins = await page
    .frameLocator('#storybook-preview-iframe')
    .locator('body')
    .evaluate(() =>
      [...document.querySelectorAll('#storybook-highlights-root > div[popover]')].flatMap(
        (el) => /<circle[^>]* fill="([^"]+)"/.exec(decodeURIComponent(el.style.borderImageSource))?.[1] ?? [],
      ),
    );
  const numbers = await page
    .locator('[data-colab-mark-number]')
    .evaluateAll((list) => list.map((el) => getComputedStyle(el).backgroundColor));
  return { pins: [...new Set(pins)].join(), numbers: [...new Set(numbers.map(hex))].join() };
};
for (const [storybook, story, expected] of [
  ['light', 'light', '#0071c2'],
  ['light', 'dark', '#4cb3ff'],
  ['dark', 'light', '#0071c2'],
  ['dark', 'dark', '#4cb3ff'],
]) {
  const session = await launch({ dpr: 2, width: 1400, height: 900, colorScheme: storybook });
  await session.page.goto(`${SB}/?path=/story/${HEADER}&globals=theme:${story}`);
  await session.page.getByRole('tab', { name: /^Comments/ }).click();
  const same = async () => {
    const { pins, numbers } = await colours(session);
    return pins === expected && numbers === expected;
  };
  check(
    `${storybook} Storybook, ${story} story: one blue on the story and in the list`,
    await until(same),
    await colours(session),
  );
  await session.page.screenshot({ path: `${OUT}/story-marks-blue-${storybook}-${story}.png` });
  await session.browser.close();
}
await browser.close();

const dark = await launch({ dpr: 2, width: 1400, height: 900, colorScheme: 'dark' });
await dark.page.goto(`${SB}/?path=/story/${HEADER}&globals=theme:dark`);
await dark.page.getByRole('tab', { name: /^Comments/ }).click();
await dark.page.locator('[data-colab-thread-row="acme"]').click();
await dark.page
  .frameLocator('#storybook-preview-iframe')
  .locator('#storybook-highlights-root > div[popover]')
  .nth(1)
  .waitFor();
await dark.page.waitForTimeout(500);
await dark.page.screenshot({ path: `${OUT}/story-marks-dark.png` });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();
done();
