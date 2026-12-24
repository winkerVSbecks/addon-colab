// The agent on the canvas, against a real dev server:
// - a story file saved while no agent is active shows no agent;
// - after a tool call, an edit shows the agent on that component's stories and no others;
// - show_presence shows its message, then a check, then goes away;
// - on a landing page longer than the screen, the icon is on the element an edit changed (markup or CSS),
//   says which way it is when it is out of view, and otherwise stays on screen at the frame;
// - the end-of-turn hook asks for a comment once, and not after the agent has commented.
// Run with `pnpm check:browser collection-agent-presence`.
import { readFileSync, writeFileSync } from 'node:fs';

import {
  check,
  COLLECTION_ID,
  COLLECTION_URL,
  done,
  launch,
  SB,
  waitForCollection,
  waitForIds,
  writeCollection,
} from './collection-lib.mjs';

const FILE = new URL('../src/stories/Button.tsx', import.meta.url);
const LANDING = new URL('./fixtures/LandingPage.tsx', import.meta.url);
const LANDING_CSS = new URL('./fixtures/landing-page.css', import.meta.url);
const landing = { [LANDING]: readFileSync(LANDING, 'utf8'), [LANDING_CSS]: readFileSync(LANDING_CSS, 'utf8') };
/** Edits a landing page file from its original. */
const change = (file, from, to) => {
  if (!landing[file].includes(from)) throw new Error(`not in ${file}: ${from}`);
  writeFileSync(file, landing[file].replace(from, to));
};
const original = readFileSync(FILE, 'utf8');
const edit = (n) => writeFileSync(FILE, `${original}// agent presence check ${n}\n`);

const LANDING_STORY = 'checks-landing-page--long';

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
      text: badge.textContent,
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

  // The landing page, scrolled to its middle.
  await writeCollection({ storyIds: [LANDING_STORY] });
  await waitForIds(page, ['item-0']);
  const box = () =>
    page.evaluate(() => {
      const manager = document.querySelector('#storybook-preview-iframe');
      const doc = manager.contentDocument;
      const rect = (el, by = 1, from = { left: 0, top: 0 }) => {
        const r = el.getBoundingClientRect();
        return { left: from.left + r.left * by, top: from.top + r.top * by, bottom: from.top + r.bottom * by };
      };
      const iframe = doc.querySelector('iframe[data-story-frame-iframe]');
      const badge = doc.querySelector('[data-colab-agent-presence]');
      const story = iframe?.contentDocument;
      const zoom = iframe ? iframe.getBoundingClientRect().width / iframe.offsetWidth : 1;
      const of = (selector) => {
        const element = story?.querySelector(selector);
        return element && rect(element, zoom, iframe.getBoundingClientRect());
      };
      return {
        ready: !!story?.querySelector('#storybook-root footer'),
        live: !!iframe?.closest('[data-story-frame-live]'),
        canvas: rect(doc.querySelector('[data-colab-canvas]')),
        badge: badge && { ...rect(badge), on: badge.dataset.on, toward: badge.dataset.toward },
        quote: of('blockquote'),
        plan: of('.plan-team'),
        heading: of('h1'),
      };
    });
  const until = async (ok, timeout = 10000) => {
    const end = Date.now() + timeout;
    let now;
    do {
      now = await box();
      if (ok(now)) return true;
      await page.waitForTimeout(50);
    } while (Date.now() < end);
    console.log('       last:', JSON.stringify(now));
    return false;
  };
  const onScreen = ({ badge, canvas }) => !!badge && badge.top >= canvas.top && badge.bottom <= canvas.bottom;
  /** The icon stands on the element's top left corner. */
  const stands = (now, name) =>
    now.badge?.on === 'element' &&
    !now.badge.toward &&
    Math.abs(now.badge.bottom - now[name].top) < 12 &&
    Math.abs(now.badge.left + 14 - now[name].left) < 2;
  const pan = async (dy, dx = 0) => {
    await page.mouse.move(700, 500);
    await page.mouse.wheel(dx, dy);
    await page.waitForTimeout(300);
  };

  await until(({ ready, live }) => ready && live);
  // 100%, with the heading scrolled away and the quote in view.
  await page.evaluate(() =>
    document.querySelector('#storybook-preview-iframe').contentDocument.querySelector('[data-colab-canvas]').focus(),
  );
  await page.keyboard.press('0');
  await page.waitForTimeout(600);
  const { quote, canvas } = await box();
  await pan(quote.top - canvas.top - 300, quote.left - canvas.left - 300);
  await tool('show_presence', { storyIds: [LANDING_STORY], state: 'working' });
  check(
    'with no element known, it stays on screen while the top of the frame is not',
    await until((now) => onScreen(now) && now.badge.on === 'frame' && now.heading.bottom < now.canvas.top),
  );

  change(LANDING, 'We ship twice as fast', 'We ship three times as fast');
  check('an edit to markup shows it on the changed element', await until((now) => stands(now, 'quote')));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-element.png') });
  await pan(-120);
  check('and it stays there as the canvas moves', stands(await box(), 'quote'), await box());

  change(LANDING_CSS, '.plan-team {', '.plan-team { color: teal;');
  check(
    'an edit to CSS moves it to what the changed rule matches, saying which way when that is out of view',
    await until((now) => onScreen(now) && now.badge.on === 'element' && now.badge.toward === 'down'),
  );
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-toward.png') });
  const below = await box();
  await pan(below.plan.top - below.canvas.top - 300);
  check('and it is on that element once in view', await until((now) => stands(now, 'plan')), await box());

  await tool('show_presence', { storyIds: [LANDING_STORY], state: 'working', selector: 'h1' });
  check('an element the agent names comes first', await until((now) => onScreen(now) && now.badge.toward === 'up'));
  await tool('show_presence', { storyIds: [LANDING_STORY], state: 'working', selector: 'section' });
  check(
    'a selector that matches several elements is ignored for the changed one',
    await until((now) => stands(now, 'plan')),
  );
  await tool('show_presence', { storyIds: [LANDING_STORY], state: 'done' });
  await until(({ badge }) => !badge);
  await hook({ hook_event_name: 'Stop', stop_hook_active: true });
  check('no page errors', errors.length === 0, errors);
} finally {
  writeFileSync(FILE, original);
  for (const file of [LANDING, LANDING_CSS]) writeFileSync(file, landing[file]);
  await browser.close();
}
done();
