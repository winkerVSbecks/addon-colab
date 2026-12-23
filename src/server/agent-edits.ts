/**
 * Turns hot updates into "the agent is editing this story". A changed file is followed up Vite's module
 * graph to the nearest story files that render it, so an edit to `Button.tsx` is an edit to the Button
 * stories, not to every page with a button in it. An edit whose nearest story files are many (a theme, a
 * token file) points at no story in particular and is ignored.
 */
import { basename, dirname, relative, resolve } from 'node:path';

import type { Plugin } from 'vite';

import type { AgentActivity, EditedStoryFile } from './agent-activity';
import type { StoryIndex } from './mcp/tools';

/** More nearest story files than this and the edit is not about any one of them. */
const MAX_STORY_FILES = 5;

const toPosix = (path: string) => path.replace(/\\/g, '/');
/** `Button.stories.tsx`, `Button.module.css` and `Button.tsx` are all `button`. */
const stem = (file: string) => basename(file).split('.')[0]!.toLowerCase();

/** The part of a Vite module this reads. */
export interface ModuleLike {
  file: string | null;
  importers: Iterable<ModuleLike>;
}

/** The nearest story files that import a changed file, directly or not (the file itself if it is one). */
export function nearestStoryFiles(
  changedFile: string,
  modules: Iterable<ModuleLike>,
  isStoryFile: (file: string) => boolean,
): string[] {
  if (isStoryFile(changedFile)) return [changedFile];
  let level = new Set(modules);
  const seen = new Set(level);
  while (level.size) {
    const found = new Set<string>();
    for (const { file } of level) if (file && isStoryFile(file)) found.add(file);
    if (found.size) {
      const files = [...found];
      // Imports through one barrel file put every story at the same distance: prefer the file's own.
      const closest =
        [
          files.filter((file) => stem(file) === stem(changedFile)),
          files.filter((file) => dirname(file) === dirname(changedFile)),
        ].find((matches) => matches.length) ?? files;
      return closest.length > MAX_STORY_FILES ? [] : closest;
    }
    const next = new Set<ModuleLike>();
    for (const module of level) {
      for (const importer of module.importers) {
        if (seen.has(importer)) continue;
        seen.add(importer);
        next.add(importer);
      }
    }
    level = next;
  }
  return [];
}

/** The index's stories by absolute, `/`-separated story file. */
function byStoryFile(stories: StoryIndex, cwd: string): Map<string, EditedStoryFile> {
  const files = new Map<string, EditedStoryFile>();
  for (const [storyId, { importPath }] of Object.entries(stories)) {
    const file = toPosix(resolve(cwd, importPath));
    const known = files.get(file);
    if (known) known.storyIds.push(storyId);
    else files.set(file, { storyFile: importPath, storyIds: [storyId] });
  }
  return files;
}

/** Reports the agent's edits to `activity`. Never changes or delays a hot update. */
export function agentEditsPlugin(
  activity: AgentActivity,
  { stories, cwd = process.cwd() }: { stories: () => Promise<StoryIndex>; cwd?: string },
): Plugin {
  return {
    name: 'storybook-addon-colab:agent-edits',
    apply: 'serve',
    handleHotUpdate({ file, server }) {
      if (file.startsWith('\0') || !activity.active()) return;
      const modules = [...(server.moduleGraph.getModulesByFile(file) ?? [])];
      void stories()
        .then((index) => {
          const files = byStoryFile(index, cwd);
          const nearest = nearestStoryFiles(toPosix(file), modules, (candidate) => files.has(toPosix(candidate)));
          activity.edited(
            toPosix(relative(cwd, file)),
            nearest.map((storyFile) => files.get(toPosix(storyFile))!),
          );
        })
        // A story file saved half-written can fail the index; the next save reports again.
        .catch(() => undefined);
    },
  };
}
