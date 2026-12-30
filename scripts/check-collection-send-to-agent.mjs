// Comments sent straight to the agent, against a real dev server:
// - a comment written on the canvas reaches a waiting agent (`colab-wait`) on Enter, once, as "Picked up";
// - with no agent listening it waits, and the sidebar says so;
// - Batch holds comments back and sends them together;
// - a reply in a story page's Comments panel is sent too, and the agent's answer clears its mark.
// Run with `pnpm check:browser collection-send-to-agent`.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  check,
  COLLECTION_ID,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  SB,
  waitForCollection,
} from './collection-lib.mjs';
import { storyElement, writeCommentCollection } from './comments-lib.mjs';

const WAIT = fileURLToPath(new URL('../dist/wait.js', import.meta.url));
if (!existsSync(WAIT)) throw new Error('dist/wait.js is missing: run `pnpm build` first');

/** Runs `colab-wait` as Claude Code's hook does; resolves with its exit code and stderr. */
function agentWaits(session) {
  const child = spawn(process.execPath, [WAIT, '--url', SB], { stdio: ['pipe', 'ignore', 'pipe'] });
  child.stdin.end(JSON.stringify({ session_id: session, hook_event_name: 'Stop' }));
  let text = '';
  child.stderr.on('data', (chunk) => (text += chunk));
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, text })));
}
const tool = async (name, args = {}) => {
  const response = await fetch(`${SB}/colab/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  return JSON.parse((await response.json()).result.content[0].text);
};
const thread = (id, body) => ({
  id,
  author: 'user',
  body,
  anchor: { type: 'story', itemId: 'item-1', storyId: 'example-button--primary' },
  status: 'open',
  createdAt: '2026-12-01T10:00:00.000Z',
  replies: [],
});

await writeCommentCollection({
  items: [{ id: 'item-1', storyId: 'example-button--primary' }],
  threads: [thread('t-one', 'First'), thread('t-two', 'Second')],
});
// Checks before this one used the same Storybook as an agent: take what they left and end that agent's turn.
for (let blocked = true; blocked; ) {
  const response = await fetch(`${SB}/colab/agent-hook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hook_event_name: 'Stop', stop_hook_active: true }),
  });
  if (!response.ok) throw new Error(`The agent hook answered ${response.status}`);
  blocked = (await response.json()).decision === 'block';
}
const { browser, page, errors } = await launch({ dpr: 2, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 1);
const preview = page.frameLocator('#storybook-preview-iframe');
const bar = (agent) => preview.locator(`[data-colab-agent-bar="${agent}"]`);
const shows = (locator) =>
  locator
    .first()
    .waitFor({ timeout: 8000 })
    .then(
      () => true,
      () => false,
    );
const row = (id) => preview.locator(`[data-colab-thread-row="${id}"]`);
const reply = async (scope, id, text) => {
  const box = scope.locator(`[data-colab-thread="${id}"] [data-colab-composer="reply"]`);
  if (!(await box.count())) await scope.locator(`[data-colab-thread-row="${id}"]`).click();
  await box.fill(text);
  await box.press('Enter');
};
const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

await page.waitForTimeout(1500);
await page.locator('body').press('c');
check('with no agent, the sidebar says so', await shows(bar('away')));

let waiting = agentWaits('one');
check('a waiting agent shows as listening', await shows(bar('listening')));
const at = (await storyElement(page, 'item-1', { selector: 'button' })).element;
await page.mouse.click(at.x, at.y);
await preview.locator('[data-colab-composer="thread"]').fill('Make this button blue');
check('the new comment’s box says an agent listens', await shows(preview.locator('[data-colab-agent-note]')));
await shot('listening');
await preview.locator('[data-colab-composer="thread"]').press('Enter');
let got = await waiting;
check('Enter wakes the agent with the comment', got.code === 2 && got.text.includes('Make this button blue'), got);
const saved = readCollection().threads.find(({ body }) => body === 'Make this button blue');
check('its thread shows Picked up', await shows(row(saved.id).filter({ hasText: 'Picked up' })));
check('the agent shows as working', await shows(bar('working')));
await shot('picked-up');
await tool('reply_to_thread', { collectionId: COLLECTION_ID, threadId: saved.id, body: 'Blue now' });
await row(saved.id).filter({ hasNotText: 'Picked up' }).waitFor({ timeout: 8000 });
check('the agent’s answer clears it', true);

await preview.locator('[data-colab-batch]').click();
await reply(preview, 't-one', 'Batched one');
await shows(row('t-one').filter({ hasText: 'Held for batch' }));
await reply(preview, 't-two', 'Batched two');
const sendBatch = preview.locator('[data-colab-send-batch]');
check('Batch holds comments', await shows(sendBatch.filter({ hasText: 'Send 2' })));
check('an open thread says so too', await shows(row('t-two').getByText('Held for batch')));
await shot('batch');
waiting = agentWaits('one');
await shows(bar('listening'));
await sendBatch.click();
got = await waiting;
check(
  'the batch reaches the agent together',
  got.text.includes('Batched one') && got.text.includes('Batched two') && got.text.includes('2 threads'),
  got,
);
await preview.locator('[data-colab-batch]').click();

await page.goto(`${SB}/?path=/story/example-button--primary&addonPanel=storybook-addon-colab/comments-panel`);
const panel = page.locator('[data-colab-comments-panel]');
if (!(await panel.isVisible().catch(() => false))) await page.getByRole('tab', { name: /^Comments/ }).click();
await reply(panel, 't-one', 'From the story page');
check(
  'a reply on a story page waits for an agent that asks',
  await shows(panel.locator('[data-colab-thread-row="t-one"]').filter({ hasText: /Sent|Waiting for agent/ })),
);
check('and shows in the thread', await shows(panel.getByText('From the story page')));
await shot('story-page');
const { threads } = await tool('wait_for_comments', { seconds: 5 });
check(
  'wait_for_comments returns it',
  threads.length === 1 && threads[0].replies.at(-1).body === 'From the story page',
  threads,
);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
