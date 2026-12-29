#!/usr/bin/env node
/**
 * `colab-wait`: waits until the user sends a comment from Storybook, writes it to stderr and exits with code 2.
 * As a Claude Code hook with `asyncRewake`, that wakes an idle session with the comment. Exits with 0, silently,
 * when there is nothing to wait for.
 */
import { setTimeout as sleep } from 'node:timers/promises';

import { waitForComments } from './wait-for-comments';

const USAGE = 'Usage: colab-wait [--url http://localhost:6006]';

/** What a hook gives on stdin; nothing when run by hand. */
async function hookInput(): Promise<{ session_id?: string; hook_event_name?: string }> {
  if (process.stdin.isTTY) return {};
  const read = async () => {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    return text;
  };
  try {
    return JSON.parse(await Promise.race([read(), sleep(1000, '{}')])) ?? {};
  } catch {
    return {};
  }
}

const args = process.argv.slice(2);
const at = args.indexOf('--url');
const url = at === -1 ? 'http://localhost:6006' : args[at + 1];
if (args.includes('--help') || !url || !URL.canParse(url)) {
  console.log(USAGE);
  process.exit(args.includes('--help') ? 0 : 1);
}
const { session_id: session, hook_event_name: event } = await hookInput();
const text = await waitForComments({ url, session, ended: event === 'SessionEnd' });
if (text) process.stderr.write(`${text}\n`, () => process.exit(2));
else process.exit(0);
