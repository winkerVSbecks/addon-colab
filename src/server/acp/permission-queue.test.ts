import { describe, expect, it } from 'vitest';

import { createPermissionQueue, type PermissionQueue } from './permission-queue';
import type { PermissionAsk } from './types';

const OPTIONS = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' as const },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' as const },
];
const ONE: PermissionAsk = { requestId: 'one', title: 'Edit a file', options: OPTIONS };
const TWO: PermissionAsk = { requestId: 'two', title: 'Run a command', options: OPTIONS };

interface Setup {
  queue: PermissionQueue;
  /** What happened, in order: `show:<id>`, `show:none`, `settled:<id>`, `<id>=<answer>`. */
  log: string[];
}

function setup(): Setup {
  const log: string[] = [];
  const queue = createPermissionQueue({
    shown: (ask) => log.push(`show:${ask?.requestId ?? 'none'}`),
    settled: (ask) => log.push(`settled:${ask.requestId}`),
  });
  for (const ask of [ONE, TWO]) void queue.ask(ask).then((optionId) => log.push(`${ask.requestId}=${optionId}`));
  return { queue, log };
}

describe('createPermissionQueue', () => {
  it('shows requests made at once one after the other', async () => {
    const { queue, log } = setup();
    expect([queue.answer('one', 'allow'), queue.answer('two', null)]).toEqual([true, true]);
    await Promise.resolve();
    expect(log).toMatchInlineSnapshot(`
      [
        "show:one",
        "settled:one",
        "show:two",
        "settled:two",
        "show:none",
        "one=allow",
        "two=null",
      ]
    `);
  });

  it.each([
    { name: 'a request that is not the one shown', input: { requestId: 'two', optionId: 'allow' } },
    { name: 'an option the request does not have', input: { requestId: 'one', optionId: 'always' } },
    { name: 'a request it never had', input: { requestId: 'three', optionId: null } },
  ])('does not take an answer for $name', async ({ input }) => {
    const { queue, log } = setup();
    expect(queue.answer(input.requestId, input.optionId)).toBe(false);
    await Promise.resolve();
    expect(log).toEqual(['show:one']);
  });

  it('refuses every request left without showing any', async () => {
    const { queue, log } = setup();
    queue.refuseAll();
    await Promise.resolve();
    expect(log).toEqual(['show:one', 'settled:one', 'settled:two', 'one=null', 'two=null']);
    expect(queue.answer('one', 'allow')).toBe(false);
  });
});
