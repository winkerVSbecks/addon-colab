/**
 * Canvases as sidebar entries (dev server only). Three pieces, wired up in `src/preset.ts`:
 *
 * 1. `canvasStoriesEntry`: adds `<canvasDir>/*.json` to the `stories` list, so Storybook indexes and
 *    watches the canvas files like story files.
 * 2. `createCanvasIndexer`: turns each canvas file into one story entry titled "Canvases". It never
 *    throws: a missing, malformed or invalid file becomes an entry marked invalid, because one error
 *    from an indexer makes `/index.json` fail and blanks the whole sidebar.
 * 3. `canvasVitePlugin`: serves each canvas file as an import-free CSF stub whose only story renders
 *    nothing. The canvas page itself is drawn by the addon's preview decorator
 *    (`src/canvas-page/decorator.ts`) when the story has the `colabCanvas` parameter. The stub never
 *    reads the file, so a broken file cannot break the preview, and store writes cause no reload.
 */
import { mkdirSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';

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
 * Matches canvas files directly inside `dir` (absolute), on any path separator. Dotfiles (the
 * store's temp files are `.<id>.json.<pid>.<rand>.tmp`) and nested folders do not match.
 */
export function canvasFilePattern(dir: string): RegExp {
  const base = escapeRegExp(dir.replace(/[\\/]+$/, '')).replace(/\\\\|\//g, '[\\\\/]');
  return new RegExp(`^${base}[\\\\/][^\\\\/.][^\\\\/]*\\.json$`);
}

/** The canvas file id for a path: the file name without `.json`. */
export function canvasFileId(fileName: string): string {
  return basename(fileName.replace(/\\/g, '/'), FILE_SUFFIX);
}

/** The `stories` entry for the canvas directory. Creates the directory so the glob has something to watch. */
export function canvasStoriesEntry(dir: string): StoriesEntry {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    console.error(`[addon-colab] cannot create the canvas directory ${dir}`, error);
  }
  return { directory: dir, files: `*${FILE_SUFFIX}`, titlePrefix: '' };
}

/** What the indexer knows about one canvas file. Exported for tests. */
export type CanvasEntryInfo =
  | { fileId: string; valid: true; name: string; sharedName?: boolean }
  | { fileId: string; valid: false };

/** Reads a canvas file for the sidebar. Never throws; `null` when the file is gone. */
export async function readCanvasEntryInfo(fileName: string): Promise<CanvasEntryInfo | null> {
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
 * Whether another valid canvas in the same folder has this name. Storybook re-indexes only the file
 * that changed, so the older of two canvases with one name keeps its plain label until it is next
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

/** The index entry for a canvas file. Exported for tests. */
export function canvasIndexInput(fileName: string, info: CanvasEntryInfo): StoryIndexInput {
  return {
    type: 'story',
    importPath: fileName,
    exportName: canvasExportName(info.fileId),
    // Stable across renames: the id comes from the file name, the sidebar label from the canvas name.
    metaId: canvasMetaId(info.fileId),
    title: CANVAS_TITLE,
    name: info.valid
      ? canvasEntryName(info.name, info.fileId, !!info.sharedName)
      : `${info.fileId}${FILE_SUFFIX} (invalid)`,
    // Canvases are not components: keep them out of docs pages, test runs and the component
    // manifest that other tools (MCP, docs) read.
    tags: [CANVAS_TAG, ...(info.valid ? [] : [INVALID_CANVAS_TAG]), '!autodocs', '!test', '!manifest'],
  };
}

/**
 * The indexer for canvas files in `dir`. With `published` (a `storybook build`) it claims canvas
 * files but indexes nothing: the project's own `stories` globs can still cover the canvas folder
 * (`./canvases/*.json`), and without an indexer for them Storybook would fail with "no matching
 * indexer". Canvases need the dev server, so a static build must not publish them as broken pages.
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

/** The CSF module served for a canvas file. Import-free: bare imports are not rewritten this late. */
export function canvasCsfStub(fileId: string): string {
  const meta = {
    id: canvasMetaId(fileId),
    title: CANVAS_TITLE,
    parameters: {
      layout: 'fullscreen',
      [CANVAS_PARAMETER]: fileId,
      // A canvas has no args or actions. The manager hides the whole addon panel on canvas pages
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
 * regenerates it, as a hot update, whenever any stories file changes, canvas files included.
 */
export const STORIES_MODULE_ID = '\0virtual:/@storybook/builder-vite/storybook-stories.js';

/** Vite plugin that serves canvas files in `dir` as CSF stubs. */
export function canvasVitePlugin(dir: string): Plugin {
  const pattern = canvasFilePattern(dir);
  const isCanvasFile = (id: string) => pattern.test(id.split('?')[0] ?? id);
  let server: ViteDevServer | undefined;
  /** The stories module's code as last sent to the browser (from its generator, before transforms). */
  let storiesCode: string | undefined;
  const generateStories = async () => {
    const loaded = await server?.pluginContainer.load(STORIES_MODULE_ID);
    return typeof loaded === 'string' ? loaded : (loaded?.code ?? undefined);
  };
  return {
    name: 'storybook-addon-colab:canvas-entries',
    enforce: 'post',
    configureServer(devServer) {
      server = devServer;
    },
    // Resolve canvas files even once deleted: right after a delete, Storybook can regenerate its stories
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
    transform(_code, id) {
      if (id === STORIES_MODULE_ID && server) {
        void generateStories().then((code) => (storiesCode = code));
        return null;
      }
      if (!isCanvasFile(id)) return null;
      return { code: canvasCsfStub(canvasFileId(id.split('?')[0] ?? id)), map: null };
    },
    // Store writes must not re-import the module (that would remount the page), and a deleted file
    // must not reload the preview. Storybook's own index watcher still updates the sidebar when a
    // canvas is added, renamed or removed.
    //
    // Every canvas save also makes Storybook regenerate its stories module as a hot update, and a
    // frozen preview (`freeze=finished`, every story frame on a canvas page) reloads on any hot update.
    // When the regenerated code is the same (a canvas edited, not added or removed), the update is
    // dropped, so saving a canvas does not reload its stories. Code changes still update as before.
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
 * Keeps the canvas tags out of the sidebar's tag filter (they are how the addon recognises canvas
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
 * The preset hooks for canvas entries, given how the preset finds the canvas directory. Canvases
 * need the dev server (the store lives there), so `storybook build` gets no canvas entries at all
 * rather than pages that cannot load: the canvas folder is not added to `stories`, and the indexer
 * returns nothing even when the project's own globs cover the folder. The Vite plugin stays, so a
 * covered canvas file is still bundled as a harmless stub instead of being parsed as JSON.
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
