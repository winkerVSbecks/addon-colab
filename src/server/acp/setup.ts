import type { Options } from 'storybook/internal/types';

import packageJson from '../../../package.json' with { type: 'json' };
import type { AgentActivity } from '../agent-activity';
import type { CollectionStore } from '../collection-store';
import { COLAB_MCP_ENDPOINT } from '../mcp/http';
import type { StoryIndex } from '../mcp/tools';
import { type AgentService, createAgentService, disabledAgentService } from './service';
import type { AgentCommand } from './types';

/** Set to `1` to run agents on a dev server that other machines can reach. */
export const ANY_HOST_ENV = 'COLAB_AGENTS_ANY_HOST';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** An agent in the addon's `agents` option. */
export interface AgentConfig {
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

/** The `agents` option as commands, with the problems found in it. */
export interface CheckedAgents {
  agents: AgentCommand[];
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

export function agentCommands(config: unknown): CheckedAgents {
  if (config === undefined) return { agents: [], errors: [] };
  if (!Array.isArray(config)) return { agents: [], errors: ['agents: expected a list'] };
  const agents: AgentCommand[] = [];
  const errors: string[] = [];
  config.forEach((entry: Partial<AgentConfig> | null, index) => {
    const at = `agents[${index}]`;
    if (!entry || typeof entry !== 'object') return errors.push(`${at}: expected an object`);
    if (!isText(entry.name)) return errors.push(`${at}.name: expected text`);
    if (!isText(entry.command)) return errors.push(`${at}.command: expected a program to run`);
    if (
      entry.args !== undefined &&
      !(Array.isArray(entry.args) && entry.args.every((arg) => typeof arg === 'string'))
    ) {
      return errors.push(`${at}.args: expected a list of strings`);
    }
    const id = isText(entry.id) ? entry.id : slug(entry.name);
    if (agents.some((agent) => agent.id === id)) return errors.push(`${at}: another agent already has the id "${id}"`);
    agents.push({
      id,
      name: entry.name.trim(),
      command: entry.command,
      args: entry.args ?? [],
      ...(entry.env ? { env: entry.env } : {}),
      ...(isText(entry.mode) ? { mode: entry.mode } : {}),
    });
  });
  return { agents, errors };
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
export function getAgentService(options: ServerOptions & { agents?: unknown }, deps: Dependencies): AgentService {
  const key = serviceKey(deps.store.dir, options.port);
  const known = services.get(key);
  if (known) return known;

  const warn = (message: string): void => console.warn(`[addon-colab] ${message}`);
  const { agents, errors } = agentCommands(options.agents);
  for (const error of errors) warn(`${error}; that agent is left out`);
  const blocked = agents.length ? agentRunsBlocked(options) : undefined;
  // A static build never runs them: nothing to say.
  if (blocked && options.configType === 'DEVELOPMENT') warn(`Not running agents: ${blocked}.`);

  const service =
    agents.length && !blocked
      ? createAgentService({
          agents,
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
