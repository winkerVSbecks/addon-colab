// Tests scripts/collections-aside.mjs with real processes: a check stopped by a signal puts back what
// it set aside itself; one killed with SIGKILL is covered by the runner's putBackAll.
// Run with `node scripts/test-collections-aside.mjs`.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { putBackAll } from './collections-aside.mjs';

const MODULE = pathToFileURL(fileURLToPath(new URL('collections-aside.mjs', import.meta.url))).href;
let failed = 0;
const check = (name, ok, detail) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};

/** A collections folder with the check's own file and two left by earlier checks. */
function folder() {
  const work = mkdtempSync(join(tmpdir(), 'aside-'));
  const dir = join(work, 'collections');
  mkdirSync(dir);
  for (const name of ['collection.json', 'other.json', 'inbox.json'])
    writeFileSync(join(dir, name), `"${name} before"`);
  return { work, dir };
}

/** A check that sets the others aside, makes its own Inbox, and waits to be stopped. */
function run(dir, signal) {
  const code = `
    import { rmSync, writeFileSync } from 'node:fs';
    import { setAside } from ${JSON.stringify(MODULE)};
    const dir = ${JSON.stringify(dir)};
    process.on('exit', () => rmSync(dir + '/inbox.json', { force: true }));
    setAside(dir, 'test', ['collection.json']);
    writeFileSync(dir + '/inbox.json', '"the check’s own"');
    console.log('ready');
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve) => {
    child.stdout.on('data', (chunk) => {
      if (!chunk.toString().includes('ready')) return;
      check(
        `${signal}: the others are set aside while it runs`,
        readdirSync(dir).sort().join() === 'collection.json,inbox.json',
      );
      child.kill(signal);
    });
    child.on('close', resolve);
  });
}

const contents = (dir) =>
  Object.fromEntries(
    readdirSync(dir)
      .sort()
      .map((name) => [name, JSON.parse(readFileSync(join(dir, name), 'utf8'))]),
  );
const before = {
  'collection.json': 'collection.json before',
  'inbox.json': 'inbox.json before',
  'other.json': 'other.json before',
};

for (const signal of ['SIGTERM', 'SIGINT']) {
  const { work, dir } = folder();
  await run(dir, signal);
  check(
    `${signal}: the check puts them back itself`,
    JSON.stringify(contents(dir)) === JSON.stringify(before),
    contents(dir),
  );
  check(`${signal}: and removes the aside folder`, !existsSync(join(work, 'test-aside')));
  rmSync(work, { recursive: true });
}

const { work, dir } = folder();
await run(dir, 'SIGKILL');
check('SIGKILL: they stay aside', existsSync(join(work, 'test-aside')));
const back = putBackAll(dir);
check('the runner puts them back', JSON.stringify(contents(dir)) === JSON.stringify(before), contents(dir));
check('and says which', back.sort().join() === 'test-aside/inbox.json,test-aside/other.json', back);
check('and removes the aside folder', !existsSync(join(work, 'test-aside')));
check('nothing to put back the second time', putBackAll(dir).length === 0);
rmSync(work, { recursive: true });

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exitCode = failed ? 1 : 0;
