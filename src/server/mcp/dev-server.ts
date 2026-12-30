/**
 * Mounts the collection MCP endpoint on the Storybook dev server. Called from the preset's
 * `experimental_devServer` hook, so it runs inside the dev server process and shares the collection
 * store (and its per-collection locks and change events) with the browser channel. Never opened by a
 * second process: two writers in one collection directory lose writes.
 */
import type { IncomingMessage, ServerResponse, Server } from 'node:http';

import { isValidHost } from 'storybook/internal/core-server';
import type { Options } from 'storybook/internal/types';

import { createImageHandler, IMAGES_ROUTE } from '../comment-images';
import { startGuide } from '../../guidance/broker';
import { resolveGuide } from '../../guidance/target';
import packageJson from '../../../package.json' with { type: 'json' };
import { getCollectionStore } from '../collection-store';
import { collectionStoryId } from '../../collection-entry';
import { storiesFromIndex } from './format';
import { waitForIndexEntry } from './index-wait';
import { getAgentActivity } from '../agent-activity';
import { COLAB_AGENT_INBOX_ENDPOINT } from '../../agent-inbox';
import { COLAB_AGENT_HOOK_ENDPOINT } from '../agent-hook';
import { getAgentInbox } from '../agent-inbox';
import { COLAB_MCP_ENDPOINT, createAgentHookHandler, createAgentInboxHandler, createMcpRequestHandler } from './http';
import type { StoryIndex } from './tools';

/**
 * Whether a local program can guide the open Storybook. Only on a dev server that listens on 127.0.0.1:
 * Storybook does when no host is given, and `startGuide` checks the address it bound. Needs an
 * owner-private Unix socket, so not on Windows.
 */
export function guidanceEnabled(options: Pick<Options, 'configType' | 'host' | 'port'>) {
  return (
    options.configType === 'DEVELOPMENT' &&
    (!options.host || options.host === '127.0.0.1') &&
    !!options.port &&
    !!process.getuid
  );
}

/** The part of Storybook's polka app this needs. */
export interface DevServerApp {
  server?: Server;
  all(path: string, handler: (req: IncomingMessage, res: ServerResponse) => unknown): unknown;
}

import type { IndexEntry } from './format';

interface StoryIndexGeneratorLike {
  getIndex(): Promise<{ entries: Record<string, IndexEntry> }>;
}

/** Storybook's current story index entries, read through its own generator. */
async function indexEntries(options: Options) {
  const generator = (await options.presets.apply<unknown>('storyIndexGenerator')) as StoryIndexGeneratorLike;
  return (await generator.getIndex()).entries;
}

/** The stories in Storybook's index (not docs entries or collections). */
export const indexedStories = async (options: Options): Promise<StoryIndex> =>
  storiesFromIndex(await indexEntries(options));

export async function registerColabMcp(app: DevServerApp, options: Options, { dir }: { dir: string }): Promise<void> {
  const core = await options.presets.apply('core', {});
  const hostOptions = {
    host: options.host,
    allowedHosts: core?.allowedHosts,
    localAddress: options.localAddress,
    networkAddress: options.networkAddress,
  };
  const store = getCollectionStore({ dir });

  const activity = getAgentActivity(dir);
  const inbox = getAgentInbox(dir);
  const isAllowedOriginHost = (host: string) => isValidHost(host, hostOptions);

  const index = () => indexEntries(options);
  // HTTP MCP has no caller authentication. Only an owner-private socket can request a local view change.
  if (app.server && options.port && guidanceEnabled(options)) {
    startGuide(app.server, Number(options.port), async (args) => resolveGuide(args, await index(), store));
  }
  const stories = () => indexedStories(options);
  // Storybook picks a new collection file up through its file watcher; wait until the index has it.
  const waitForCollection = async (collectionId: string) => {
    const listed = await waitForIndexEntry(async () => Object.keys(await index()), collectionStoryId(collectionId));
    if (!listed) console.warn(`[addon-colab] MCP: collection "${collectionId}" is not in Storybook's index yet`);
    return listed;
  };

  app.all(
    COLAB_MCP_ENDPOINT,
    createMcpRequestHandler({
      store,
      activity,
      inbox,
      stories,
      waitForCollection,
      version: packageJson.version,
      isAllowedOriginHost,
    }),
  );
  app.all(IMAGES_ROUTE, createImageHandler(store.dir, isAllowedOriginHost));
  const shared = { store, activity, inbox, stories, isAllowedOriginHost };
  app.all(COLAB_AGENT_HOOK_ENDPOINT, createAgentHookHandler(shared));
  app.all(COLAB_AGENT_INBOX_ENDPOINT, createAgentInboxHandler(shared));
}
