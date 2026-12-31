/**
 * The formatting a comment can have: `code`, a fenced block of code, and quotes. A comment is kept as it was typed,
 * so an agent, a diff or an older version of the addon reads the same characters. Safe to import anywhere.
 *
 * It follows Markdown for these, except that a quote needs the space after its `>`: ">50%" is not one.
 */
export interface FormatBlock {
  kind: 'text' | 'quote' | 'code';
  text: string;
}

const FENCE = /^ {0,3}(`{3,})[^`]*$/;
const QUOTE = /^ {0,3}>(?: (.*))?$/;

/** A comment cut into its quotes, its code blocks and the text between them. Never empty. */
export function formatBlocks(text: string): FormatBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: { kind: FormatBlock['kind']; lines: string[] }[] = [];
  const add = (kind: 'text' | 'quote', line: string) => {
    const last = blocks.at(-1);
    if (last?.kind === kind) last.lines.push(line);
    else blocks.push({ kind, lines: [line] });
  };
  // Once a fence has no end, no later one of its length or longer has either.
  let unclosed = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const length = FENCE.exec(line)?.[1]!.length ?? 0;
    if (length && length < unclosed) {
      const end = lines.findIndex(
        (other, at) => at > i && /^ {0,3}`{3,}\s*$/.test(other) && other.trim().length >= length,
      );
      if (end !== -1) {
        blocks.push({ kind: 'code', lines: lines.slice(i + 1, end) });
        i = end;
        continue;
      }
      unclosed = length;
    }
    const quote = QUOTE.exec(line);
    if (quote) add('quote', quote[1] ?? '');
    else add('text', line);
  }
  if (blocks.length === 1 && blocks[0]!.kind === 'text') return [{ kind: 'text', text }];
  // Blocks keep their own distance, so the empty lines around them go.
  const shown = blocks
    .map(({ kind, lines }) => ({ kind, text: kind === 'code' ? lines.join('\n') : trimLines(lines) }))
    .filter((block) => block.text);
  return shown.length ? shown : [{ kind: 'text', text }];
}

function trimLines(lines: readonly string[]): string {
  const from = lines.findIndex((line) => line.trim());
  return from === -1 ? '' : lines.slice(from, lines.findLastIndex((line) => line.trim()) + 1).join('\n');
}

/** Text cut at its inline `code`: what is between two runs of as many backticks, on one line. */
export function inlineParts(text: string): (string | { code: string })[] {
  const parts: (string | { code: string })[] = [];
  let from = 0;
  let start = 0;
  for (const line of text.split('\n')) {
    const runs = [...line.matchAll(/`+/g)];
    const last = new Map(runs.map((run, i) => [run[0].length, i]));
    for (let i = 0; i < runs.length; i++) {
      const { length } = runs[i]![0];
      if (last.get(length)! <= i) continue;
      const open = i++;
      while (runs[i]![0].length !== length) i++;
      const at = start + runs[open]!.index;
      if (at > from) parts.push(text.slice(from, at));
      const code = text.slice(at + length, start + runs[i]!.index);
      // One space each side lets code start or end with a backtick.
      parts.push({ code: code.trim() && /^ .* $/.test(code) ? code.slice(1, -1) : code });
      from = start + runs[i]!.index + length;
    }
    start += line.length + 1;
  }
  if (from < text.length || !parts.length) parts.push(text.slice(from));
  return parts;
}

/** The words of a comment without the characters that format it, for a label. */
export const unformatted = (text: string): string =>
  formatBlocks(text)
    .map((block) =>
      block.kind === 'code'
        ? block.text
        : inlineParts(block.text)
            .map((part) => (typeof part === 'string' ? part : part.code))
            .join(''),
    )
    .join('\n');
