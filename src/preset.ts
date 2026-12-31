import { SHARE_PREVIEW_SOCKETS } from './collection-page/frame/dev-sockets';
import { PARK_LIVE_SCRIPT } from './collection-page/frame/park-live';
// Node-side preset: collection storage over Storybook's server channel. The MCP endpoint is added here too.
import { fileURLToPath } from 'node:url';
import { isAbsolute, join, resolve } from 'node:path';

import type { Options } from 'storybook/internal/types';

import { enabled, registerOverview, type OverviewProvider } from './server/overview';
import type { ChannelLike } from './channel';
import { PAUSED_TIMERS_SCRIPT } from './paused-timers';
import {
  type AgentChatMode,
  type AgentConfig,
  closeAgentService,
  getAgentService,
  registerAgentRuns,
} from './server/acp/index';
import { getAgentActivity } from './server/agent-activity';
import { agentEditsPlugin } from './server/agent-edits';
import { getAgentInbox } from './server/agent-inbox';
import { registerAgentInbox, registerAgentPresence, registerCollectionChannel } from './server/collection-channel';
import { collectionEntryPresets, STORIES_MODULE_ID } from './server/collection-index';
import { getCollectionStore } from './server/collection-store';
import { type DevServerApp, guidanceEnabled, indexedStories, registerColabMcp } from './server/mcp/dev-server';

/** Addon options, set in `.storybook/main` as `{ name: 'storybook-addon-colab', options: { collectionDir } }`. */
export interface ColabAddonOptions {
  /** Where collection files live. Relative paths resolve against the project root. Default `<configDir>/collections`. */
  collectionDir?: string;
  /** Dev only. Public frozen renders approved by this project. */
  overview?: OverviewProvider;
  /** Dev only. Scan the collection document with axe and leave nested stories to their own checks. */
  collectionA11y?: 'document';
  /**
   * Dev only. Coding agents that speak ACP, which the dev server starts to work on comment threads when the
   * user asks: ids from the ACP registry (`'claude-acp'`), `'*'` for all of its agents, or commands of your
   * own (`{ name, command, args }`). The first is the default. Agents run only while Storybook listens on
   * this machine alone.
   */
  agents?: AgentConfig[];
  /**
   * Dev only. How threads sent together reach the agent. `'per-thread'` (default): each thread has its own
   * chat, and they run one after another. `'shared'`: one chat for all of them, so the agent sees them at once.
   */
  agentChats?: AgentChatMode;
  /** Dev only. Set to false when a Vite plugin needs a separate HMR socket for each preview. */
  sharePreviewSockets?: boolean;
  /**
   * Whether a static build (`storybook build`) includes the collections, read-only. Default `true`;
   * `false` leaves them out. The dev server always has them.
   */
  publishCollections?: boolean;
}

/** The collection directory for these preset options. */
export function collectionDirFor(options: Pick<Options, 'configDir'> & ColabAddonOptions): string {
  if (options.collectionDir) {
    return isAbsolute(options.collectionDir) ? options.collectionDir : resolve(process.cwd(), options.collectionDir);
  }
  return join(resolve(options.configDir), 'collections');
}

/** Storybook's `core.allowedHosts`: `true` (anything) when it cannot be read, so agents then stay off. */
async function allowedHosts(options: Options): Promise<readonly string[] | true> {
  try {
    const core = await options.presets.apply<{ allowedHosts?: string[] | true }>('core', {});
    return core?.allowedHosts ?? [];
  } catch {
    return true;
  }
}

// Same hook Storybook's core features (save story, create story, open in editor) use; dev server only.
const channels = new Map<string, ChannelLike>();
const servicesByOrigin = new Map<string, NonNullable<ReturnType<typeof registerOverview>>>();
const scope = (options: Options) => JSON.stringify([options.configDir, options.port]);
export const experimental_serverChannel = async <C extends ChannelLike>(
  channel: C,
  options: Options & ColabAddonOptions,
): Promise<C> => {
  const store = getCollectionStore({ dir: collectionDirFor(options) });
  try {
    await store.watch();
  } catch (error) {
    console.error(
      `[addon-colab] cannot watch ${store.dir}; edits made outside Storybook will not show until reload`,
      error,
    );
  }
  if (enabled(options)) channels.set(scope(options), channel);
  registerCollectionChannel(channel, store);
  const activity = getAgentActivity(store.dir);
  registerAgentPresence(channel, activity);
  registerAgentInbox(channel, getAgentInbox(store.dir), store);
  registerAgentRuns(
    channel,
    getAgentService(
      { ...options, allowedHosts: await allowedHosts(options) },
      { store, activity, stories: () => indexedStories(options) },
    ),
  );
  return channel;
};

// MCP endpoint for coding agents: served by this dev server and backed by the same store.
export const experimental_devServer = async <A extends DevServerApp>(
  app: A,
  options: Options & ColabAddonOptions,
): Promise<A> => {
  if (enabled(options)) {
    const key = scope(options);
    const service = registerOverview(app, options, (keys, reason) =>
      channels.get(key)?.emit('colab:overview-expired', keys, reason),
    );
    if (service) {
      servicesByOrigin.set(key, service);
      app.server?.once('close', () => {
        if (servicesByOrigin.get(key) === service) {
          servicesByOrigin.delete(key);
          channels.delete(key);
        }
      });
    }
  }
  const { dir } = getCollectionStore({ dir: collectionDirFor(options) });
  app.server?.once('close', () => closeAgentService(dir, options.port));
  await registerColabMcp(app, options, { dir: collectionDirFor(options) });
  return app;
};

// Collections as sidebar entries: one "Collections" entry per collection file. A static build has them
// read-only unless `publishCollections` is false. `tags` keeps the collection tags out of the sidebar's tag filter;
// `storyIndexGenerator` puts the Collections section first in the sidebar, whatever the project's sort.
export const {
  stories,
  experimental_indexers,
  viteFinal: entriesViteFinal,
  tags,
  storyIndexGenerator,
} = collectionEntryPresets<Options & ColabAddonOptions>(
  collectionDirFor,
  (options) => options.publishCollections !== false,
  (options) => servicesByOrigin.get(scope(options))?.invalidate(),
);

export async function viteFinal<C extends { plugins?: unknown[] }>(config: C, options: Options & ColabAddonOptions) {
  const entries = await entriesViteFinal(config, options);
  const base =
    options.configType === 'PRODUCTION'
      ? entries
      : {
          ...entries,
          plugins: [
            ...(entries.plugins ?? []),
            agentEditsPlugin(getAgentActivity(collectionDirFor(options)), { stories: () => indexedStories(options) }),
          ],
        };
  if (!enabled(options)) return base;
  const key = scope(options);
  const dir = resolve(collectionDirFor(options));
  return {
    ...base,
    plugins: [
      ...(base.plugins ?? []),
      {
        name: 'storybook-addon-colab:overview-revisions',
        configureServer({ watcher }: { watcher: { on: (name: string, handler: (file: string) => void) => unknown } }) {
          const update = (file: string) => {
            // The synthetic index also changes for collection-only updates.
            // collectionVitePlugin compares its non-collection importers.
            if (file === STORIES_MODULE_ID) return;
            if (resolve(file, '..') === dir && file.endsWith('.json')) return;
            servicesByOrigin.get(key)?.invalidate(file);
          };
          for (const name of ['change', 'add', 'unlink']) watcher.on(name, update);
        },
      },
    ],
  };
}

export function parkLiveEnabled(o: Pick<Options, 'host' | 'port' | 'configType'>) {
  return process.env.COLAB_PARK_LIVE === '1' && o.configType === 'DEVELOPMENT' && o.host === '127.0.0.1' && !!o.port;
}

// Storybook hides every user-rendered body child while preparing. During
// a CoLab-owned transition, the leased real pixels remain the visual cover.
// Preserve Storybook's own preparing status for accessibility and leave its
// normal loading surface untouched for all other navigation.
const HANDOFF_STYLE = `<style>
body.sb-show-preparing-story:has(>[data-colab-handoff])>:is([data-colab-handoff],[data-colab-handoff-shield]){display:block}
body.sb-show-preparing-story:has(>[data-colab-handoff])>.sb-preparing-story.sb-wrapper{background-color:var(--colab-handoff-fill,revert-layer);opacity:0;pointer-events:none}
</style>`;

// Paused story frames stop JavaScript animations too, including loops that hold the browser's timer
// functions from before Storybook's freezer replaced them. Run before any preview module so imports
// capture the guarded timers. See src/paused-timers.ts.
export const previewHead = (head = '', options?: Options & ColabAddonOptions) =>
  `${options?.configType === 'DEVELOPMENT' && options.sharePreviewSockets !== false ? SHARE_PREVIEW_SOCKETS : ''}${PAUSED_TIMERS_SCRIPT}\n${options && guidanceEnabled(options) ? '<meta name="colab-guidance">' : ''}${options && enabled(options) ? '<meta name="colab-fit">' + HANDOFF_STYLE : ''}${options && parkLiveEnabled(options) ? PARK_LIVE_SCRIPT + '<meta name="colab-park-live">' : ''}${head}`;

export const managerEntries = (entries: string[], options: Options) =>
  guidanceEnabled(options) ? [...entries, fileURLToPath(new URL('./guide-manager.js', import.meta.url))] : entries;

// The same preset loads in the dev server and its attached CLI. Only the CLI can run the actions, on a
// Storybook at 127.0.0.1 (`loopbackPort` in ./guidance/toolset).
export async function services<T>(entries: T): Promise<T> {
  const { registerGuideToolset } = await import('./guidance/toolset');
  registerGuideToolset();
  return entries;
}
