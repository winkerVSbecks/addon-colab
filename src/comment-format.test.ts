import { describe, expect, it } from 'vitest';

import { formatBlocks, inlineParts, unformatted } from './comment-format';

const text = (value: string) => ({ kind: 'text', text: value });
const quote = (value: string) => ({ kind: 'quote', text: value });
const code = (value: string) => ({ kind: 'code', text: value });

describe('formatBlocks', () => {
  it.each([
    ['plain text stays as it is', 'One\n\nTwo ', [text('One\n\nTwo ')]],
    ['a quote and an answer', '> Make it red\n> and bold\n\nDone.', [quote('Make it red\nand bold'), text('Done.')]],
    ['a quote after text', 'You said:\n> red', [text('You said:'), quote('red')]],
    ['no quote without a space', '>50% of it\n->x', [text('>50% of it\n->x')]],
    ['a code block', 'Use\n```tsx\n<A>\n  > b\n</A>\n```\nhere', [text('Use'), code('<A>\n  > b\n</A>'), text('here')]],
    ['a longer fence around a fence', '````\n```\nx\n```\n````', [code('```\nx\n```')]],
    ['a fence with no end is text', '```\nx', [text('```\nx')]],
    ['nothing but marks is text', '>', [text('>')]],
  ])('%s', (_, input, expected) => expect(formatBlocks(input)).toEqual(expected));
});

describe('inlineParts', () => {
  it.each([
    ['code in a sentence', 'Set `gap: 8px` here', ['Set ', { code: 'gap: 8px' }, ' here']],
    ['two', '`a``b` `c`', [{ code: 'a``b' }, ' ', { code: 'c' }]],
    ['a backtick in code', '`` `x` ``', [{ code: '`x`' }]],
    ['a lone backtick', 'it`s `fine', ['it', { code: 's ' }, 'fine']],
    ['not across lines', 'a ` b\nc ` d', ['a ` b\nc ` d']],
    ['on a later line', 'a\nb `c`', ['a\nb ', { code: 'c' }]],
    ['nothing', 'plain', ['plain']],
  ])('%s', (_, input, expected) => expect(inlineParts(input)).toEqual(expected));
});

it('stays fast on the longest comment', () => {
  const started = performance.now();
  for (const unit of ['`', '` ', '`` ` ', '```\n', '````a\n', '> \n']) unformatted(unit.repeat(10_000 / unit.length));
  expect(performance.now() - started).toBeLessThan(1000);
});

it('gives a label the words only', () => {
  expect(unformatted('> Use `red`\n\nDone')).toBe('Use red\nDone');
  expect(unformatted('No format')).toBe('No format');
});
