// The agent on the canvas, against a real dev server:
// - a story file saved while no agent is active shows no agent;
// - after a tool call, an edit shows the agent on that component's stories and no others;
// - show_presence shows its message, then a check, then goes away;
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
  check('no page errors', errors.length === 0, errors);
} finally {
  writeFileSync(FILE, original);
  await browser.close();
}
done();
