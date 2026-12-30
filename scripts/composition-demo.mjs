// Run three independent Storybook dev servers. Only the host loads CoLab.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const port = Number(process.env.COLAB_PORT ?? 6430);
const root = resolve('.sb-composition-' + port);
const children = [];
let stopping = false;
function stop() {
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
for (const [offset, name, color] of [
  [1, 'Ocean', '#075985'],
  [2, 'Forest', '#166534'],
  [0, 'Host', '#6b21a8'],
]) {
  const dir = resolve(root, name);
  mkdirSync(dir, { recursive: true });
  const refs = offset
    ? {}
    : Object.fromEntries(
        ['Ocean', 'Forest'].map((title, i) => [
          title.toLowerCase(),
          { title, url: 'http://127.0.0.1:' + (port + i + 1) },
        ]),
      );
  writeFileSync(
    dir + '/main.ts',
    `export default {
    framework:'@storybook/react-vite',stories:['./Counter.stories.tsx'],
    refs: ${JSON.stringify(refs)},
    addons: ${offset ? '[]' : "[import.meta.resolve('../../.storybook/local-preset.ts')]"}
  }`,
  );
  writeFileSync(
    dir + '/Counter.stories.tsx',
    `
    import React from 'react';
    export default { title:'Counter', loaders: [async () => { await window.__holdCounterRender; return {}; }] };
    export function Primary(){
      const [count,setCount] = React.useState(0);
      return <div><button style={{background:'${color}',color:'white',border:0,borderRadius:10,padding:24,fontSize:24,width:'100%',cursor:'pointer'}} onClick={()=>setCount(count+1)}>${name} · {count}</button>
      {count%2===1 && <div style={{height:'max(120px, 600px - 100vw)',display:'grid',placeItems:'center',font:'18px system-ui',color:'${color}'}}>Click again to collapse</div>}</div>
    }
    export const Secondary = () => <div>${name}</div>;
  `,
  );
  if (!offset) {
    mkdirSync(dir + '/collections', { recursive: true });
    const now = new Date().toISOString();
    try {
      writeFileSync(
        dir + '/collections/composition.json',
        JSON.stringify({
          schemaVersion: 3,
          id: 'composition',
          name: 'Composition',
          view: 'grid',
          createdAt: now,
          updatedAt: now,
          items: [],
          threads: [],
        }),
        { flag: 'wx' },
      );
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  if (!offset)
    for (const { url } of Object.values(refs)) {
      for (let i = 0; i < 150 && !stopping; i++) {
        if (
          await fetch(url + '/index.json').then(
            (r) => r.ok,
            () => false,
          )
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  if (stopping) break;
  // Spawn Storybook directly so SIGTERM reaches the server, not a pnpm wrapper.
  const child = spawn(
    resolve('node_modules/.bin/storybook'),
    ['dev', '--ci', '--exact-port', '-p', String(port + offset), '-c', dir],
    { stdio: 'inherit' },
  );
  children.push(child);
  child.on('exit', () => {
    if (!stopping) {
      process.exitCode = 1;
      stop();
    }
  });
}
if (!stopping) console.log('http://127.0.0.1:' + port + '/?path=/story/colab-collection-composition--collection');
