/** Comment images on disk, and the dev server's route for them. See `../comment-images` for where they live. */
import { createHash } from 'node:crypto';
import { mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, utimes, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';

import { type CollectionFile, isCollectionId, type Thread } from '../collection-file';
import {
  type CommentImage,
  IMAGE_FILE_PATTERN,
  IMAGE_TYPES,
  type ImageInput,
  type ImageType,
  IMAGES_PATH,
  imageTypeOf,
  MAX_FILE_SIDE,
  MAX_IMAGE_BYTES,
} from '../comment-images';
import { originAllowed } from './mcp/http';

/** How long the file of a deleted comment is kept, for Undo. */
const KEEP_UNUSED_MS = 24 * 60 * 60 * 1000;

const folderOf = (dir: string, collectionId: string) => join(dir, 'images', collectionId);

export const imagePath = (dir: string, collectionId: string, file: string) => join(folderOf(dir, collectionId), file);

/** What the bytes are, whatever the file was called. SVG is not one of them: it can carry scripts. */
export function sniffImage(data: Buffer): ImageType | undefined {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a/.test(data.toString('latin1', 0, 6))) return 'image/gif';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

/** An image's size in px from its header, or `undefined` when it can't be told. */
export function imageSize(data: Buffer): { width: number; height: number } | undefined {
  const type = sniffImage(data);
  try {
    if (type === 'image/png') return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
    if (type === 'image/gif') return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
    if (type === 'image/webp') {
      const format = data.toString('latin1', 12, 16);
      if (format === 'VP8X') return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
      if (format === 'VP8 ') return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
      if (format !== 'VP8L') return undefined;
      const bits = data.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (type !== 'image/jpeg') return undefined;
    for (let at = 2; data[at] === 0xff; ) {
      const marker = data[at + 1]!;
      // Fill bytes before a marker.
      if (marker === 0xff) at += 1;
      // A start of frame, which has the size; C4, C8 and CC are other segments.
      else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
      else at += 2 + data.readUInt16BE(at + 2);
    }
  } catch {
    // Cut short.
  }
  return undefined;
}

/** Why a file an agent named can't be attached, in words for the agent. */
export class ImageFileError extends Error {}

/** Where an agent's images may be: the project and the temp folders, where its own tools put screenshots. */
const imageFolders = () => [process.cwd(), tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])];

const isInside = (folder: string, path: string) => {
  const way = relative(folder, path);
  return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
};

/**
 * Reads an image an agent wants on its message. Agents may call CoLab's tools without asking the user, so this
 * never reads outside `folders`: a comment could otherwise talk one into publishing a private picture.
 */
export async function readImageFile(
  path: string,
  name?: string,
  folders: readonly string[] = imageFolders(),
): Promise<ImageInput> {
  const fail = (why: string) => new ImageFileError(`image "${path}" ${why}`);
  if (!isAbsolute(path)) throw fail('must be an absolute path');
  const roots = await Promise.all(folders.map((folder) => realpath(folder).catch(() => undefined)));
  // Links followed, so one in the project can't lead out of it.
  const real = await realpath(path).catch(() => undefined);
  if (!real || !roots.some((root) => root && isInside(root, real)))
    throw fail(`is not a file in the project folder (${folders[0]}) or the temp folder; save or copy it there first`);
  let data: Buffer;
  try {
    // Checked before it is opened: opening a pipe waits for its other end.
    if (!(await stat(real)).isFile()) throw fail('is not a file');
    const file = await open(real);
    try {
      if ((await file.stat()).size > MAX_IMAGE_BYTES)
        throw fail(`is larger than ${MAX_IMAGE_BYTES / 1_000_000} MB; save a smaller one`);
      data = await file.readFile();
    } finally {
      await file.close();
    }
  } catch (error) {
    throw error instanceof ImageFileError ? error : fail("can't be read");
  }
  const size = imageSize(data);
  if (!size?.width || !size.height) throw fail('is not a PNG, JPEG, GIF or WebP image');
  if (Math.max(size.width, size.height) > MAX_FILE_SIDE)
    throw fail(`is ${size.width} × ${size.height}; the most is ${MAX_FILE_SIDE} pixels on a side`);
  return { data: data.toString('base64'), ...size, name: name ?? basename(path).slice(0, 200) };
}

export interface DecodedImage {
  data: Buffer;
  image: CommentImage;
}

/** Checks what a page sent; a string says what is wrong with it. */
export function decodeImage({ data: encoded, width, height, name }: ImageInput): DecodedImage | string {
  const data = Buffer.from(encoded, 'base64');
  const type = sniffImage(data);
  if (!type) return 'is not a PNG, JPEG, GIF or WebP image';
  if (data.length > MAX_IMAGE_BYTES) return `is larger than ${MAX_IMAGE_BYTES} bytes`;
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 20);
  return { data, image: { file: `${hash}.${IMAGE_TYPES[type]}`, width, height, ...(name ? { name } : {}) } };
}

/** Writes the files, before the message that names them is saved. */
export async function writeImages(dir: string, collectionId: string, images: readonly DecodedImage[]): Promise<void> {
  if (!images.length) return;
  await mkdir(folderOf(dir, collectionId), { recursive: true });
  for (const { data, image } of images) {
    const path = imagePath(dir, collectionId, image.file);
    const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      await writeFile(tmp, data);
      await rename(tmp, path);
    } finally {
      await rm(tmp, { force: true });
    }
  }
}

/** The image, or `undefined` when there is none by that name or the file is something else. */
export async function readImage(
  dir: string,
  collectionId: string,
  file: string,
): Promise<{ data: Buffer; type: ImageType } | undefined> {
  if (!isCollectionId(collectionId) || !IMAGE_FILE_PATTERN.test(file)) return undefined;
  const path = imagePath(dir, collectionId, file);
  try {
    if ((await stat(path)).size > MAX_IMAGE_BYTES) return undefined;
    const data = await readFile(path);
    return sniffImage(data) === imageTypeOf(file) ? { data, type: imageTypeOf(file) } : undefined;
  } catch {
    return undefined;
  }
}

const imagesOf = (threads: readonly Thread[]) =>
  threads.flatMap((thread) => [thread, ...thread.replies].flatMap(({ images }) => images ?? []));

/** Every image a collection's messages show, once each. */
export const collectionImages = (collection: CollectionFile): string[] => [
  ...new Set(imagesOf(collection.threads).map(({ file }) => file)),
];

/** A deleted thread's files stay for Undo: from now, not from when they were added. */
export async function touchImages(dir: string, collectionId: string, thread: Thread): Promise<void> {
  const now = new Date();
  for (const { file } of imagesOf([thread])) await utimes(imagePath(dir, collectionId, file), now, now).catch(() => {});
}

/** Deletes files that no message has named for a day. Only ever files this addon named. */
export async function pruneImages(dir: string, collection: CollectionFile): Promise<void> {
  const used = new Set(collectionImages(collection));
  for (const file of await readdir(folderOf(dir, collection.id)).catch(() => [] as string[])) {
    if (used.has(file) || !IMAGE_FILE_PATTERN.test(file)) continue;
    const path = imagePath(dir, collection.id, file);
    const age = Date.now() - ((await stat(path).catch(() => undefined))?.mtimeMs ?? Date.now());
    if (age > KEEP_UNUSED_MS) await rm(path, { force: true });
  }
}

/** Deletes a deleted collection's images, and their folder unless something else is in it. */
export async function removeImages(dir: string, collectionId: string): Promise<void> {
  const folder = folderOf(dir, collectionId);
  for (const file of await readdir(folder).catch(() => [] as string[]))
    if (IMAGE_FILE_PATTERN.test(file)) await rm(join(folder, file), { force: true });
  await rmdir(folder).catch(() => {});
}

export const IMAGES_ROUTE = `/${IMAGES_PATH}/:collectionId/:file`;

/** Serves `IMAGES_ROUTE`. Like the rest of the dev server it asks for no sign-in; other sites can't embed the images. */
export function createImageHandler(dir: string, isAllowedOriginHost: (host: string) => boolean) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const fail = (status: number, text: string) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(text);
    };
    if (!originAllowed(req.headers.origin, isAllowedOriginHost)) return fail(403, 'Invalid origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return fail(405, 'Method not allowed');
    }
    const [collectionId = '', file = ''] = (req.url ?? '').split('?')[0]!.split('/').slice(-2);
    const image = await readImage(dir, collectionId, file);
    if (!image) return fail(404, 'No such image');
    res.writeHead(200, {
      'Content-Type': image.type,
      'Content-Length': image.data.length,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      // Named by their content, so a file never changes.
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
    res.end(req.method === 'HEAD' ? undefined : image.data);
  };
}
