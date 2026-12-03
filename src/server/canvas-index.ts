/**
 * Collections as sidebar entries (dev server only). Three pieces, wired up in `src/preset.ts`:
 *
 * 1. `canvasStoriesEntry`: adds `<canvasDir>/*.json` to the `stories` list, so Storybook indexes and
 *    watches the collection files like story files.
 * 2. `createCanvasIndexer`: turns each collection file into one story entry titled "Collections". It never
 *    throws: a missing, malformed or invalid file becomes an entry marked invalid, because one error
 *    from an indexer makes `/index.json` fail and blanks the whole sidebar.
 * 3. `canvasVitePlugin`: serves each collection file as an import-free CSF stub whose only story renders
 *    nothing. The collection page itself is drawn by the addon's preview decorator
 *    (`src/collection-page/decorator.ts`) when the story has the `colabCanvas` parameter. The stub never
 *    reads the file, so a broken file cannot break the preview, and store writes cause no reload.
 */
import { mkdirSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';

import type { Indexer, StoriesEntry, StoryIndexInput } from 'storybook/internal/types';
import type { Plugin, ViteDevServer } from 'vite';

import { parseCanvasFile } from '../canvas-file';
import {
  CANVAS_PARAMETER,
  CANVAS_TAG,
  CANVAS_TITLE,
  INVALID_CANVAS_TAG,
  canvasEntryName,
  canvasExportName,
  canvasMetaId,
  canvasNameKey,
} from '../canvas-entry';

const FILE_SUFFIX = '.json';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches collection files directly inside `dir` (absolute), on any path separator. Dotfiles (the
 * store's temp files are `.<id>.json.<pid>.<rand>.tmp`) and nested folders do not match.
 */
export function canvasFilePattern(dir: string): RegExp {
  const base = escapeRegExp(dir.replace(/[\\/]+$/, '')).replace(/\\\\|\//g, '[\\\\/]');
  return new RegExp(`^${base}[\\\\/][^\\\\/.][^\\\\/]*\\.json$`);
}

/** The collection file id for a path: the file name without `.json`. */
function canvasFileId(fileName: string): string {
  return basename(fileName.replace(/\\/g, '/'), FILE_SUFFIX);
}

/** The `stories` entry for the collection directory. Creates the directory so the glob has something to watch. */
function canvasStoriesEntry(dir: string): StoriesEntry {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    console.error(`[addon-colab] cannot create the collection directory ${dir}`, error);
  }
  return { directory: dir, files: `*${FILE_SUFFIX}`, titlePrefix: '' };
}

/** What the indexer knows about one collection file. Exported for tests. */
type CanvasEntryInfo =
  | { fileId: string; valid: true; name: string; sharedName?: boolean }
  | { fileId: string; valid: false };

/** Reads a collection file for the sidebar. Never throws; `null` when the file is gone. */
async function readCanvasEntryInfo(fileName: string): Promise<CanvasEntryInfo | null> {
  const fileId = canvasFileId(fileName);
  let text: string;
  try {
    text = await readFile(fileName, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return { fileId, valid: false };
  }
  try {
    const result = parseCanvasFile(text);
    // Same rule as the store: the id inside the file must match its name.
    if (result.ok && result.canvas.id === fileId) return { fileId, valid: true, name: result.canvas.name };
  } catch {
    // parseCanvasFile reports problems as results; this is only a guard.
  }
  return { fileId, valid: false };
}

/**
 * Whether another valid collection in the same folder has this name. Storybook re-indexes only the file
 * that changed, so the older of two collections with one name keeps its plain label until it is next
 * indexed; the newer one, which is indexed when it appears or is renamed, is the one marked.
 */
async function nameIsShared(fileName: string, fileId: string, name: string): Promise<boolean> {
  const dir = dirname(fileName);
  const key = canvasNameKey(name);
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return false;
  }
  for (const file of files) {
    if (file.startsWith('.') || !file.endsWith(FILE_SUFFIX) || canvasFileId(file) === fileId) continue;
    const other = await readCanvasEntryInfo(join(dir, file));
    if (other?.valid && canvasNameKey(other.name) === key) return true;
  }
  return false;
}

/** The index entry for a collection file. Exported for tests. */
function canvasIndexInput(fileName: string, info: CanvasEntryInfo): StoryIndexInput {
  return {
    type: 'story',
    importPath: fileName,
    exportName: canvasExportName(info.fileId),
    // Stable across renames: the id comes from the file name, the sidebar label from the collection name.
    metaId: canvasMetaId(info.fileId),
    title: CANVAS_TITLE,
    name: info.valid
      ? canvasEntryName(info.name, info.fileId, !!info.sharedName)
      : `${info.fileId}${FILE_SUFFIX} (invalid)`,
    // Collections are not components: keep them out of docs pages, test runs and the component
    // manifest that other tools (MCP, docs) read.
    tags: [CANVAS_TAG, ...(info.valid ? [] : [INVALID_CANVAS_TAG]), '!autodocs', '!test', '!manifest'],
  };
}

/**
 * The indexer for collection files in `dir`. With `published` (a `storybook build`) it claims collection
 * files but indexes nothing: the project's own `stories` globs can still cover the collection folder
 * (`./collections/*.json`), and without an indexer for them Storybook would fail with "no matching
 * indexer". Collections need the dev server, so a static build must not publish them as broken pages.
 */
export function createCanvasIndexer(dir: string, { published = false }: { published?: boolean } = {}): Indexer {
  return {
    test: canvasFilePattern(dir),
    createIndex: async (fileName) => {
      if (published) return [];
      try {
        const info = await readCanvasEntryInfo(fileName);
        if (!info) return [];
        if (info.valid) info.sharedName = await nameIsShared(fileName, info.fileId, info.name);
        return [canvasIndexInput(fileName, info)];
      } catch (error) {
        console.error(`[addon-colab] could not index ${fileName}`, error);
        return [];
      }
    },
  };
}

/** The CSF module served for a collection file. Import-free: bare imports are not rewritten this late. */
export function canvasCsfStub(fileId: string): string {
  const meta = {
    id: canvasMetaId(fileId),
    title: CANVAS_TITLE,
    parameters: {
      layout: 'fullscreen',
      [CANVAS_PARAMETER]: fileId,
      // A collection has no args or actions. The manager hides the whole addon panel on collection pages
      // (`src/manager/layout.ts`); this also hides these two panels if a project replaces that.
      controls: { disable: true },
      actions: { disable: true },
    },
  };
  return [
    `export default ${JSON.stringify(meta)};`,
    `export const ${canvasExportName(fileId)} = { render: () => null };`,
  ].join('\n');
}

/**
 * Storybook's generated module that imports every stories file (`@storybook/builder-vite`). Storybook
 * regenerates it, as a hot update, whenever any stories file changes, collection files included.
 */
export const STORIES_MODULE_ID = '\0virtual:/@storybook/builder-vite/storybook-stories.js';

const toPosix = (path: string) => path.replace(/\\/g, '/');

/** One `"<path>": () => import("<specifier>")` line of the generated `importers` object. */
const IMPORTER_LINE = /^\s*"(?:[^"\\]|\\.)*":\s*\(\)\s*=>\s*import\(("(?:[^"\\]|\\.)*")\),?\s*$/;
const IMPORTER_CALL = 'importers[path]()';

interface StoriesModuleCanvasOptions {
  /** Whether an import specifier in the module (an absolute file path) is a collection file. */
  isCanvasFile: (specifier: string) => boolean;
  /** How the module names files in the collection folder: `./` + the folder relative to the working directory. */
  keyPrefix: string;
  /** The folder's URL on the dev server, ending in `/` (e.g. `/@fs/abs/collections/`). */
  urlPrefix: string;
}

/**
 * Rewrites Storybook's generated stories module so it lists no collection files: collection paths are
 * imported by URL at run time instead. The module's code then does not change when a collection is
 * created or deleted, so that hot update can be dropped like a collection edit (see `handleHotUpdate`),
 * and frozen story frames, which reload on any hot update, stay put. Returns `null` when the code
 * does not have the expected shape (a different Storybook version); it is then left as it is.
 */
export function withoutCanvasImporters(code: string, options: StoriesModuleCanvasOptions): string | null {
  if (code.split(IMPORTER_CALL).length !== 2) return null;
  const kept: string[] = [];
  for (const line of code.split('\n')) {
    const match = IMPORTER_LINE.exec(line);
    if (!match) {
      kept.push(line);
      continue;
    }
    let specifier: unknown;
    try {
      specifier = JSON.parse(match[1]!);
    } catch {
      // Not a plain string: keep the line.
    }
    if (typeof specifier === 'string' && options.isCanvasFile(specifier)) continue;
    // Every entry ends in a comma (valid in an object literal), so which line was last does not matter.
    kept.push(line.replace(/,?\s*$/, ','));
  }
  const fallback = [
    '',
    `const colabCanvasKeyPrefix = ${JSON.stringify(options.keyPrefix)};`,
    `const colabCanvasUrlPrefix = ${JSON.stringify(options.urlPrefix)};`,
    '/* storybook-addon-colab: collection files are imported by URL, so creating or deleting one does not change this module. */',
    'function colabCanvasImporter(path) {',
    '  const key = String(path).replace(/\\\\/g, "/");',
    '  const file = key.startsWith(colabCanvasKeyPrefix) ? key.slice(colabCanvasKeyPrefix.length) : "";',
    '  if (!/^[^/.][^/]*\\.json$/.test(file)) return undefined;',
    '  return () => import(/* @vite-ignore */ colabCanvasUrlPrefix + encodeURIComponent(file) + "?import");',
    '}',
  ];
  return [...kept, ...fallback].join('\n').replace(IMPORTER_CALL, '(importers[path] ?? colabCanvasImporter(path))()');
}

/** Vite plugin that serves collection files in `dir` as CSF stubs. */
export function canvasVitePlugin(dir: string, { cwd = process.cwd() }: { cwd?: string } = {}): Plugin {
  const pattern = canvasFilePattern(dir);
  const isCanvasFile = (id: string) => pattern.test(id.split('?')[0] ?? id);
  let server: ViteDevServer | undefined;
  let base = '/';
  const relativeDir = toPosix(relative(cwd, dir));
  const canvasModule: StoriesModuleCanvasOptions = {
    isCanvasFile,
    keyPrefix: `${relativeDir.startsWith('../') ? '' : './'}${relativeDir}/`,
    // `/@fs/` + the absolute path, as Vite serves files by path (`/@fs/C:/…` on Windows).
    get urlPrefix() {
      const abs = toPosix(dir).replace(/\/+$/, '');
      return `${base}@fs${encodeURI(abs.startsWith('/') ? abs : `/${abs}`)}/`;
    },
  };
  /** The stories module's code (from its generator, without collection files) as last sent to the browser. */
  let storiesCode: string | undefined;
  const generateStories = async () => {
    const loaded = await server?.pluginContainer.load(STORIES_MODULE_ID);
    const code = typeof loaded === 'string' ? loaded : (loaded?.code ?? undefined);
    return code === undefined ? undefined : (withoutCanvasImporters(code, canvasModule) ?? code);
  };
  return {
    name: 'storybook-addon-colab:collection-entries',
    enforce: 'post',
    configureServer(devServer) {
      server = devServer;
    },
    configResolved(config) {
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
    },
    // Resolve collection files even once deleted: right after a delete, Storybook can regenerate its stories
    // module from an index that still lists the file, and an unresolvable import fails that module.
    resolveId: {
      order: 'pre',
      handler(source) {
        return isAbsolute(source) && isCanvasFile(source) ? source : null;
      },
    },
    // Load first with placeholder JSON so vite:json never parses the real (possibly broken) file.
    load: {
      order: 'pre',
      handler(id) {
        return isCanvasFile(id) ? '{}' : null;
      },
    },
    // After vite:json, swap the module for the CSF stub.
    transform(source, id) {
      if (id === STORIES_MODULE_ID && server) {
        void generateStories().then((generated) => (storiesCode = generated));
        const code = withoutCanvasImporters(source, canvasModule);
        return code === null ? null : { code, map: null };
      }
      if (!isCanvasFile(id)) return null;
      return { code: canvasCsfStub(canvasFileId(id.split('?')[0] ?? id)), map: null };
    },
    // Store writes must not re-import the module (that would remount the page), and a deleted file
    // must not reload the preview. Storybook's own index watcher still updates the sidebar when a
    // collection is added, renamed or removed.
    //
    // Every collection save also makes Storybook regenerate its stories module as a hot update, and a
    // frozen preview (`freeze=finished`, every story frame on a collection page) reloads on any hot update.
    // When the regenerated code is the same without its collection files (a collection edited, added or
    // removed), the update is dropped, so frozen frames do not reload. The preview still learns about
    // new and removed collections from Storybook's index event. Stories files added or removed still
    // update as before.
    handleHotUpdate({ file }) {
      if (isCanvasFile(file)) return [];
      if (file !== STORIES_MODULE_ID || storiesCode === undefined) return undefined;
      const previous = storiesCode;
      return generateStories().then((code) => {
        storiesCode = code;
        return code !== undefined && code === previous ? [] : undefined;
      });
    },
  };
}

/** Storybook's per-tag options (`tags` in main), as far as these hooks use them. */
type TagsOptions = Record<string, { hideFromFilterPanel?: boolean } & Record<string, unknown>>;

/**
 * Keeps the collection tags out of the sidebar's tag filter (they are how the addon recognises collection
 * entries, not something to filter by), using Storybook's `tags.<tag>.hideFromFilterPanel` option.
 * A project's own options for these tags win.
 */
export function canvasTagOptions(existing: TagsOptions = {}): TagsOptions {
  return {
    ...existing,
    [CANVAS_TAG]: { hideFromFilterPanel: true, ...existing[CANVAS_TAG] },
    [INVALID_CANVAS_TAG]: { hideFromFilterPanel: true, ...existing[INVALID_CANVAS_TAG] },
  };
}

/** Preset options these hooks read. */
type CanvasPresetOptions = { configType?: 'DEVELOPMENT' | 'PRODUCTION' };

/**
 * The preset hooks for collection entries, given how the preset finds the collection directory. Collections
 * need the dev server (the store lives there), so `storybook build` gets no collection entries at all
 * rather than pages that cannot load: the collection folder is not added to `stories`, and the indexer
 * returns nothing even when the project's own globs cover the folder. The Vite plugin stays, so a
 * covered collection file is still bundled as a harmless stub instead of being parsed as JSON.
 */
export function canvasEntryPresets<O extends CanvasPresetOptions>(dirFor: (options: O) => string) {
  return {
    stories: async (entries: StoriesEntry[] = [], options: O): Promise<StoriesEntry[]> =>
      options.configType === 'PRODUCTION' ? entries : [...entries, canvasStoriesEntry(dirFor(options))],
    experimental_indexers: async (existing: Indexer[] = [], options: O): Promise<Indexer[]> => [
      createCanvasIndexer(dirFor(options), { published: options.configType === 'PRODUCTION' }),
      ...existing,
    ],
    tags: async (existing: TagsOptions = {}): Promise<TagsOptions> => canvasTagOptions(existing),
    viteFinal: async <C extends { plugins?: unknown[] }>(config: C, options: O): Promise<C> => ({
      ...config,
      plugins: [...(config.plugins ?? []), canvasVitePlugin(dirFor(options))],
    }),
  };
}
