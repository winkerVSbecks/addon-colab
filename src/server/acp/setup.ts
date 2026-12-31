import { resolvePathInStorybookCache } from 'storybook/internal/common';
import type { Options } from 'storybook/internal/types';

import packageJson from '../../../package.json' with { type: 'json' };
import type { AgentActivity } from '../agent-activity';
import type { CollectionStore } from '../collection-store';
import { COLAB_MCP_ENDPOINT } from '../mcp/http';
import type { StoryIndex } from '../mcp/tools';
import { type AgentEntry, createAgentCatalog } from './catalog';
import { loadRegistry } from './registry';
import { type AgentService, createAgentService, disabledAgentService } from './service';

/** Set to `1` to run agents on a dev server that other machines can reach. */
export const ANY_HOST_ENV = 'COLAB_AGENTS_ANY_HOST';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** An agent the project starts with its own command. */
export interface CustomAgentConfig {
  /** Shown to the user, e.g. "Claude". */
  name: string;
  /** The program that speaks ACP on stdio, e.g. `npx`. */
  command: string;
  args?: string[];
  /** Added to the dev server's environment for the agent. */
  env?: Record<string, string>;
  /** Defaults to a slug of `name`. */
  id?: string;
  /** A session mode the agent offers, e.g. Claude's `acceptEdits`. Default: the mode the agent starts in. */
  mode?: string;
}

/** An agent of the ACP registry, with what to change about it. */
export interface RegistryAgentConfig {
  /** Its id in the registry, e.g. `claude-acp`. */
  registry: string;
  /** Shown to the user. Default: its name in the registry. */
  name?: string;
  env?: Record<string, string>;
  mode?: string;
}

/**
 * An agent in the addon's `agents` option: a registry id (`'claude-acp'`), a registry agent with
 * changes, a command of the project's own, or `'*'` for every agent of the registry.
 */
export type AgentConfig = string | RegistryAgentConfig | CustomAgentConfig;

/** The `agents` option as checked entries, with the problems found in it. */
export interface CheckedAgents {
  entries: AgentEntry[];
  errors: string[];
}

type ServerOptions = Pick<Options, 'configType' | 'host' | 'port' | 'https'> & {
  /** Storybook's `core.allowedHosts`: names besides this machine's the dev server answers to. */
  allowedHosts?: readonly string[] | true;
};

interface Dependencies {
  store: CollectionStore;
  activity: AgentActivity;
  stories: () => Promise<StoryIndex>;
}

const services = new Map<string, AgentService>();

export function agentEntries(config: unknown): CheckedAgents {
  if (config === undefined) return { entries: [], errors: [] };
  if (!Array.isArray(config)) return { entries: [], errors: ['agents: expected a list'] };
  const entries: AgentEntry[] = [];
  const errors: string[] = [];
  const ids = new Set<string>();
  const taken = (at: string, id: string): true | void => {
    if (!ids.has(id)) return void ids.add(id);
    errors.push(`${at}: another agent already has the id "${id}"`);
    return true;
  };
  config.forEach((entry: unknown, index) => {
    const at = `agents[${index}]`;
    if (entry === '*') return entries.push({ kind: 'all' });
    if (isText(entry)) return taken(at, entry) || entries.push({ kind: 'registry', id: entry });
    if (!entry || typeof entry !== 'object') return errors.push(`${at}: expected a registry id or an object`);
    const { env, mode } = entry as Partial<CustomAgentConfig>;
    if (env !== undefined && !isEnv(env)) return errors.push(`${at}.env: expected text values`);
    const shared = { ...(env ? { env } : {}), ...(isText(mode) ? { mode } : {}) };
    if ('registry' in entry) {
      const { registry, name } = entry as Partial<RegistryAgentConfig>;
      if (!isText(registry) || registry === '*') return errors.push(`${at}.registry: expected a registry id`);
      return (
        taken(at, registry) ||
        entries.push({ kind: 'registry', id: registry, ...(isText(name) ? { name: name.trim() } : {}), ...shared })
      );
    }
    const { name, command, args, id: ownId } = entry as Partial<CustomAgentConfig>;
    if (!isText(name)) return errors.push(`${at}.name: expected text`);
    if (!isText(command)) return errors.push(`${at}.command: expected a program to run`);
    if (args !== undefined && !(Array.isArray(args) && args.every((arg) => typeof arg === 'string'))) {
      return errors.push(`${at}.args: expected a list of strings`);
    }
    const id = isText(ownId) ? ownId : slug(name);
    if (taken(at, id)) return;
    entries.push({ kind: 'command', agent: { id, name: name.trim(), command, args: args ?? [], ...shared } });
  });
  return { entries, errors };
}

/**
 * Why this dev server may not run agents, or `undefined` when it may. Whoever can reach the dev server
 * can have code edited on this machine, hence loopback only.
 */
export function agentRunsBlocked(options: ServerOptions): string | undefined {
  if (options.configType !== 'DEVELOPMENT') return 'agents run from the development server only';
  if (!options.port) return 'the dev server has no port';
  if (!isLoopback(options.host) && process.env[ANY_HOST_ENV] !== '1') {
    return `the dev server listens on ${options.host}, which other machines can reach. Start Storybook without --host, or set ${ANY_HOST_ENV}=1 if you trust everything that can reach it`;
  }
  // Other host names switch off the checks that keep websites and other machines off the channel.
  const { allowedHosts = [] } = options;
  if ((allowedHosts === true || allowedHosts.length > 0) && process.env[ANY_HOST_ENV] !== '1') {
    return `core.allowedHosts lets the dev server be reached under other names. Remove it, or set ${ANY_HOST_ENV}=1 if you trust everything that can reach it`;
  }
  return undefined;
}

/** The dev server's own CoLab MCP endpoint, as an agent on this machine reaches it. */
export function localMcpUrl({ host, port, https }: ServerOptions): string {
  const name = host && LOOPBACK_HOSTS.has(host) ? (host === '::1' ? '[::1]' : host) : 'localhost';
  return `${https ? 'https' : 'http'}://${name}:${port}${COLAB_MCP_ENDPOINT}`;
}

/** Ends the agents of a dev server that closed, so one started again in this process begins anew. */
export function closeAgentService(storeDir: string, port: number | undefined): void {
  const key = serviceKey(storeDir, port);
  services.get(key)?.close();
  services.delete(key);
}

/**
 * The agent service of one dev server: created on first use, closed with the server or the process. Options are
 * read once: a later call for the same server gets the first one's.
 */
export function getAgentService(
  options: ServerOptions & { agents?: unknown; agentChats?: unknown },
  deps: Dependencies,
): AgentService {
  const key = serviceKey(deps.store.dir, options.port);
  const known = services.get(key);
  if (known) return known;

  const warn = (message: string): void => console.warn(`[addon-colab] ${message}`);
  const { entries, errors } = agentEntries(options.agents);
  for (const error of errors) warn(`${error}; that agent is left out`);
  const chats = options.agentChats === 'shared' ? 'shared' : 'per-thread';
  if (options.agentChats !== undefined && options.agentChats !== chats) {
    warn(`agentChats: expected 'per-thread' or 'shared'; using 'per-thread'`);
  }
  const blocked = entries.length ? agentRunsBlocked(options) : undefined;
  // A static build never runs them: nothing to say.
  if (blocked && options.configType === 'DEVELOPMENT') warn(`Not running agents: ${blocked}.`);

  const service =
    entries.length && !blocked
      ? createAgentService({
          agents: createAgentCatalog({
            entries,
            loadRegistry: () =>
              loadRegistry({ cacheFile: resolvePathInStorybookCache('acp-registry.json', 'addon-colab') }),
            warn,
          }),
          chats,
          cwd: process.cwd(),
          mcpUrl: localMcpUrl(options),
          store: deps.store,
          activity: deps.activity,
          stories: deps.stories,
          clientInfo: { name: 'storybook-addon-colab', version: packageJson.version },
        })
      : disabledAgentService();
  services.set(key, service);
  process.once('exit', () => service.close());
  return service;
}

function serviceKey(storeDir: string, port: number | undefined): string {
  return JSON.stringify([storeDir, port]);
}

function isLoopback(host: string | undefined): boolean {
  return host === undefined || LOOPBACK_HOSTS.has(host);
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'agent'
  );
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isEnv(value: unknown): value is Record<string, string> {
  return !!value && typeof value === 'object' && Object.values(value).every((entry) => typeof entry === 'string');
}
