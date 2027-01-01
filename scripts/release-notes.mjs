// Prints the CHANGELOG.md entry for a version, without its heading: the notes of its GitHub release.
// Fails when the version has no dated entry, so a release never goes out without one.
//
//   node scripts/release-notes.mjs 0.11.0

import { readFileSync } from 'node:fs';

const version = process.argv[2];
const lines = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').split(/\r?\n/);
const start = lines.findIndex(
  (line) => line.startsWith(`## [${version}] - `) && /^\d{4}-\d{2}-\d{2}$/.test(line.split(' - ')[1].trim()),
);
// The entry ends at the next version, or at the compare links that close the file.
const length = lines.slice(start + 1).findIndex((line) => /^## |^\[[^\]]+\]: /.test(line));
const notes = lines
  .slice(start + 1, length === -1 ? undefined : start + 1 + length)
  .join('\n')
  .trim();

if (!version || start === -1 || !notes) {
  console.error(
    `::error file=CHANGELOG.md::CHANGELOG.md needs an entry for ${version}: "## [${version}] - YYYY-MM-DD" with its changes below.`,
  );
  process.exit(1);
}
console.log(notes);
