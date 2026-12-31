import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Plugin } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Thread } from '../collection-file';
import { MAX_IMAGE_BYTES, MAX_IMAGES } from '../comment-images';
import { describeComments } from './agent-hook';
import { type ServerAgentInbox, createAgentInbox } from './agent-inbox';
import { collectionVitePlugin } from './collection-index';
import { type CollectionStore, createCollectionStore } from './collection-store';
import { createImageHandler, imageSize, readImageFile } from './comment-images';
import { createColabMcpServer } from './mcp/tools';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
/** A PNG that is not the same file as another `n`'s. */
const png = (n = 0) => ({
  data: Buffer.concat([PNG, Buffer.from([n])]).toString('base64'),
  width: 1,
  height: 1,
  name: `${n}.png`,
});

let dir: string;
let store: CollectionStore;
const folder = () => join(dir, 'images', 'board');
const files = () => readdir(folder()).catch(() => []);
const addThread = (images?: ReturnType<typeof png>[]) =>
  store.addThread({
    collectionId: 'board',
    thread: { author: 'user', body: 'Like this', anchor: { type: 'collection' }, images },
  });
const DAY = 24 * 60 * 60 * 1000;
const makeOld = async () => {
  const then = new Date(Date.now() - 2 * DAY);
  for (const file of await files()) await utimes(join(folder(), file), then, then);
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-images-'));
  store = createCollectionStore({ dir });
  await store.create({ id: 'board', name: 'Board' });
});
afterEach(async () => {
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('storing', () => {
  it('writes files beside the collection and names them in it', async () => {
    const { thread } = await addThread([png(1)]);
    expect(thread.images).toEqual([
      { file: expect.stringMatching(/^[a-f0-9]{20}\.png$/), width: 1, height: 1, name: '1.png' },
    ]);
    expect(await files()).toEqual([thread.images![0]!.file]);
    expect((await store.get({ id: 'board' })).threads[0]!.images).toEqual(thread.images);
    expect(await readFile(join(dir, 'board.json'), 'utf8')).not.toContain(png(1).data);
  });

  it('puts a reply’s images on the reply, and saves a repeated reply once', async () => {
    const { thread } = await addThread();
    const args = {
      collectionId: 'board',
      threadId: thread.id,
      replyId: 'reply-0123456789ab',
      reply: { author: 'user' as const, body: 'And this', images: [png(1)] },
    };
    await store.addReply(args);
    const { thread: again } = await store.addReply(args);
    expect(again.replies).toHaveLength(1);
    expect(again.replies[0]!.images).toHaveLength(1);
    await expect(store.addReply({ ...args, reply: { ...args.reply, images: [png(2)] } })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('creates the Inbox with its first comment’s image', async () => {
    const { thread } = await store.addInboxThread({
      thread: { author: 'user', body: 'x', anchor: { type: 'story', storyId: 'a--b' }, images: [png()] },
    });
    expect(await readdir(join(dir, 'images', 'inbox'))).toEqual([thread.images![0]!.file]);
  });

  it('refuses what is not an image, too much of it, and a missing collection, writing nothing', async () => {
    const svg = { ...png(), data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') };
    const large = { ...png(), data: Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]).toString('base64') };
    for (const images of [[png(), svg], [large], Array.from({ length: MAX_IMAGES + 1 }, (_, n) => png(n))])
      await expect(addThread(images)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      store.addThread({
        collectionId: 'gone',
        thread: { author: 'user', body: 'x', anchor: { type: 'collection' }, images: [png()] },
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await readdir(dir)).toEqual(['board.json']);
    expect((await store.get({ id: 'board' })).threads).toEqual([]);
  });

  it('never takes a file name that leads out of the folder', async () => {
    const { thread } = await addThread([png()]);
    await store.deleteThread({ collectionId: 'board', threadId: thread.id });
    const outside = [{ ...thread.images![0]!, file: '../../board.json' }];
    await expect(
      store.restoreThread({ collectionId: 'board', thread: { ...thread, images: outside } }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(await store.image('board', '../../board.json')).toBeUndefined();
    expect(await store.image('../board', thread.images![0]!.file)).toBeUndefined();
  });

  it('keeps a deleted comment’s images for Undo, however old they are, and drops them a day later', async () => {
    const { thread } = await addThread([png(1)]);
    await makeOld();
    await store.deleteThread({ collectionId: 'board', threadId: thread.id });
    const { thread: second } = await addThread([png(2)]);
    await expect.poll(files).toHaveLength(2);
    await store.restoreThread({ collectionId: 'board', thread });
    expect(await store.image('board', thread.images![0]!.file)).toMatchObject({ type: 'image/png' });

    await store.deleteThread({ collectionId: 'board', threadId: thread.id });
    await writeFile(join(folder(), 'notes.txt'), 'mine');
    await makeOld();
    const { thread: third } = await addThread([png(3)]);
    const kept = ['notes.txt', second.images![0]!.file, third.images![0]!.file].sort();
    await expect.poll(async () => (await files()).sort()).toEqual(kept);
  });

  it('deletes a collection’s images with it', async () => {
    await addThread([png()]);
    await store.delete({ id: 'board' });
    expect(await readdir(join(dir, 'images'))).toEqual([]);
  });
});

describe('serving', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    server = createServer(createImageHandler(dir, (host) => host === 'localhost:6006'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/colab/images`;
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  it('serves an image as what it is, to this Storybook only', async () => {
    const { thread } = await addThread([png(1)]);
    const url = `${base}/board/${thread.images![0]!.file}`;
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(Buffer.from(await response.arrayBuffer()).toString('base64')).toBe(png(1).data);
    expect((await fetch(url, { headers: { Origin: 'https://example.com' } })).status).toBe(403);
    expect((await fetch(url, { method: 'POST' })).status).toBe(405);
  });

  it('serves nothing else', async () => {
    await addThread([png()]);
    const name = `${'0'.repeat(20)}.png`;
    await writeFile(join(folder(), name), '<script>alert(1)</script>');
    for (const path of [`board/${name}`, 'board/board.json', 'board/..%2F..%2Fboard.json', 'none/x.png'])
      expect((await fetch(`${base}/${path}`)).status, path).toBe(404);
  });
});

describe('reading a file to attach', () => {
  // Headers only, of images 300 × 200.
  it.each([
    ['PNG', '89504e470d0a1a0a0000000d494844520000012c000000c8'],
    ['GIF', '4749463839612c01c800'],
    ['JPEG, after another segment', 'ffd8ffe000040000ffc000110800c8012c03'],
    ['WebP, lossy', '52494646000000005745425056503820000000000000009d012a2c01c800'],
    ['WebP, lossless', '5249464600000000574542505650384c000000002f2bc13100'],
    ['WebP, extended', '524946460000000057454250565038580a000000000000002b0100c70000'],
  ])('reads the size of a %s', (_, header) =>
    expect(imageSize(Buffer.from(header, 'hex'))).toEqual({ width: 300, height: 200 }),
  );
  it('gives no size for one cut short, or something else', () => {
    expect(imageSize(PNG.subarray(0, 12))).toBeUndefined();
    expect(imageSize(Buffer.from('ffd8ffe0', 'hex'))).toBeUndefined();
    expect(imageSize(Buffer.from('<svg/>'))).toBeUndefined();
  });

  it('reads only images, and only in the folders it may', async () => {
    const project = join(dir, 'project');
    await mkdir(project);
    await writeFile(join(project, 'shot.png'), PNG);
    await writeFile(join(project, 'secret.txt'), 'token');
    await writeFile(join(dir, 'private.png'), PNG);
    await symlink(join(dir, 'private.png'), join(project, 'link.png'));
    const read = (path: string) => readImageFile(path, undefined, [project]);
    expect(await read(join(project, 'shot.png'))).toEqual({
      data: PNG.toString('base64'),
      width: 1,
      height: 1,
      name: 'shot.png',
    });
    await expect(read(join(project, 'secret.txt'))).rejects.toThrow('is not a PNG');
    for (const path of [join(dir, 'private.png'), join(project, 'link.png'), `${project}/../private.png`, project])
      await expect(read(path)).rejects.toThrow('is not a file in the project folder');
    await expect(read('shot.png')).rejects.toThrow('absolute');
    await expect(read(join(project, 'none.png'))).rejects.toThrow('save or copy it there');
    await writeFile(join(project, 'large.png'), Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]));
    await expect(read(join(project, 'large.png'))).rejects.toThrow('larger than 3.5 MB');
  });
});

describe('the agent', () => {
  let client: Client;
  let inbox: ServerAgentInbox;
  type Block = { type: string; text?: string; data?: string; mimeType?: string };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })).content as Block[];
  const reply = (thread: Thread, images: ReturnType<typeof png>[]) =>
    store.addReply({ collectionId: 'board', threadId: thread.id, reply: { author: 'user', body: 'More', images } });
  beforeEach(async () => {
    inbox = createAgentInbox();
    client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([createColabMcpServer({ store, inbox, localCaller: true }).connect(b), client.connect(a)]);
  });
  afterEach(() => client.close());

  it('sees the images on open threads with list_threads, and where their files are', async () => {
    const { thread } = await addThread([png(1)]);
    const [json, label, image] = await call('list_threads', {});
    const [listed] = JSON.parse(json!.text!).threads;
    expect(listed.images).toEqual([
      { path: join(folder(), thread.images![0]!.file), width: 1, height: 1, name: '1.png' },
    ]);
    expect(label!.text).toBe(`Image "1.png" on thread ${thread.id}, from the user:`);
    expect(image).toEqual({ type: 'image', data: png(1).data, mimeType: 'image/png' });

    await store.resolveThread({ collectionId: 'board', threadId: thread.id });
    expect(await call('list_threads', {})).toHaveLength(1);
  });

  it('is told about the images list_threads leaves out, and sees them with view_thread_images', async () => {
    const { thread } = await addThread([png(1), png(2)]);
    const { reply: answer } = await reply(thread, [png(3), png(4), png(5)]);
    const listed = await call('list_threads', { collectionId: 'board' });
    expect(listed.filter(({ type }) => type === 'image')).toHaveLength(4);
    expect(listed.at(-1)!.text).toMatch(/^1 more image is on these threads.*view_thread_images/);

    const all = await call('view_thread_images', { collectionId: 'board', threadId: thread.id });
    expect(all.filter(({ type }) => type === 'image')).toHaveLength(5);
    const args = { collectionId: 'board', threadId: thread.id };
    const one = await call('view_thread_images', { ...args, replyId: answer.id });
    expect(one.flatMap(({ data }) => data ?? [])).toEqual([png(3).data, png(4).data, png(5).data]);
    const first = await call('view_thread_images', { ...args, replyId: 'first' });
    expect(first.filter(({ type }) => type === 'image')).toHaveLength(2);
    expect((await call('view_thread_images', { ...args, replyId: 'nope' }))[0]!.text).toMatch(/^NOT_FOUND/);
  });

  it('gets the images of a comment sent straight to it', async () => {
    const { thread } = await addThread([png(1)]);
    const path = join(folder(), thread.images![0]!.file);
    inbox.send('board', thread.id);
    const [json, , image] = await call('wait_for_comments', { seconds: 1 });
    expect(JSON.parse(json!.text!).threads[0].images).toMatchObject([{ path }]);
    expect(image).toEqual({ type: 'image', data: png(1).data, mimeType: 'image/png' });

    // A hook can only hand over text, so it says where the images are.
    const collection = await store.get({ id: 'board' });
    const told = describeComments([{ thread, collection }], { lookup: () => undefined, store });
    expect(told).toContain('view_thread_images');
    expect(told).toContain(path);
  });

  it('starts a thread and replies with images, and is not shown its own again', async () => {
    const path = join(dir, 'prod.png');
    await writeFile(path, PNG);
    const images = [{ path, name: 'Header in production' }];
    const saved = { width: 1, height: 1, name: 'Header in production' };
    const args = { collectionId: 'board', body: 'It looks like this', images };
    const [started] = await call('start_thread', { ...args, anchor: { type: 'collection' } });
    const { threadId } = JSON.parse(started!.text!);
    await call('reply_to_thread', { ...args, threadId });
    const [thread] = (await store.get({ id: 'board' })).threads;
    expect(thread).toMatchObject({ author: 'agent', images: [saved], replies: [{ author: 'agent', images: [saved] }] });
    expect(await store.image('board', thread!.images![0]!.file)).toMatchObject({ data: PNG });
    expect(await call('list_threads', {})).toHaveLength(1);
    const viewed = await call('view_thread_images', { collectionId: 'board', threadId });
    expect(viewed.filter(({ type }) => type === 'image')).toHaveLength(2);

    // Nothing is written when one of them can't be read.
    const [refused] = await call('reply_to_thread', { ...args, threadId, images: [...images, { path: '/etc/hosts' }] });
    expect(refused!.text).toMatch(/^INVALID_INPUT: image "\/etc\/hosts"/);
    expect((await store.get({ id: 'board' })).threads[0]!.replies).toHaveLength(1);
  });

  it('is told where a large image is instead of being sent it', async () => {
    const { thread } = await addThread([{ ...png(1), height: 9000 }]);
    const content = await call('view_thread_images', { collectionId: 'board', threadId: thread.id });
    expect(content.some(({ type }) => type === 'image')).toBe(false);
    expect(content[1]!.text).toContain(join(folder(), thread.images![0]!.file));
  });

  it('can’t name files from another computer', async () => {
    const { thread } = await addThread();
    const remote = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([createColabMcpServer({ store }).connect(b), remote.connect(a)]);
    const path = join(dir, 'shot.png');
    await writeFile(path, PNG);
    const result = await remote.callTool({
      name: 'reply_to_thread',
      arguments: { collectionId: 'board', threadId: thread.id, body: 'x', images: [{ path }] },
    });
    expect(result.isError).toBe(true);
    await remote.close();
  });

  it('is told when a file is missing', async () => {
    const { thread } = await addThread([png(1)]);
    await rm(folder(), { recursive: true });
    const content = await call('view_thread_images', { collectionId: 'board', threadId: thread.id });
    expect(content).toHaveLength(2);
    expect(content[1]!.text).toMatch(/can't be shown: .* is missing/);
  });
});

it('copies the images of published collections into a static build', async () => {
  const { thread } = await addThread([png(1)]);
  const emitted: unknown[] = [];
  const transform = (plugin: Plugin) =>
    (plugin.transform as (this: unknown, code: string, id: string) => unknown).call(
      { emitFile: (file: unknown) => emitted.push(file) },
      'export default {}',
      join(dir, 'board.json'),
    );
  transform(collectionVitePlugin(dir));
  expect(emitted).toEqual([]);
  transform(collectionVitePlugin(dir, { publish: true }));
  const { file } = thread.images![0]!;
  expect(emitted).toEqual([
    { type: 'asset', fileName: `colab/images/board/${file}`, source: Buffer.from(png(1).data, 'base64') },
  ]);
});
