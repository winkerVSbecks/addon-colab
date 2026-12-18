// Collection files a check sets aside, so it alone decides which collections hold its stories
// (check-collection-story-start.mjs). They are kept in a folder next to the collections folder,
// `<name>-aside`, and put back when the check ends: by the check itself on any exit it can see,
// and by scripts/run-browser-checks.mjs after every check, which covers a check it killed.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const SUFFIX = '-aside';

/** Moves every collection file in `dir` but `keep` (file names) aside; returns the folder they are in. */
export function setAside(dir, name, keep = []) {
  const aside = join(dirname(dir), `${name}${SUFFIX}`);
  mkdirSync(aside, { recursive: true });
  for (const file of readdirSync(dir))
    if (file.endsWith('.json') && !keep.includes(file)) renameSync(join(dir, file), join(aside, file));
  const back = () => putBack(dir, aside);
  process.on('exit', back);
  // Stopped by a signal: 'exit' (and so every exit handler, in order) does not run without this.
  for (const [signal, number] of [
    ['SIGHUP', 1],
    ['SIGINT', 2],
    ['SIGTERM', 15],
  ])
    process.once(signal, () => process.exit(128 + number));
  return aside;
}

/**
 * Puts back what was set aside in `aside` and removes the folder. A file of the same name the check made
 * (its own Inbox) is replaced: what was there before the check is what the next checks expect.
 */
export function putBack(dir, aside) {
  if (!existsSync(aside)) return [];
  const moved = [];
  for (const file of readdirSync(aside)) {
    renameSync(join(aside, file), join(dir, file));
    moved.push(file);
  }
  rmSync(aside, { recursive: true, force: true });
  return moved;
}

/** Puts back every folder of set-aside collections next to `dir`; for the runner, after each check. */
export function putBackAll(dir) {
  const parent = dirname(dir);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((entry) => entry.endsWith(SUFFIX) && entry !== basename(dir))
    .flatMap((entry) => putBack(dir, join(parent, entry)).map((file) => `${entry}/${file}`));
}
