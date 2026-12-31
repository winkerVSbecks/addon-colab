import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { AgentCommand } from './types';

export const REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
/** Milliseconds to wait for the registry. */
/** A package name with an optional version; never an option to `npx` or `uvx`, a path or a URL. */
const PACKAGE_SPEC = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(\[[\w,.-]+\])?((@|[=~<>!]=?)[\w.*+!^~<>=-]+)?$/i;
/** Variables that decide what code runs, rather than how the agent behaves. */
const UNSAFE_ENV = /^(NODE_OPTIONS|NODE_PATH|PATH|PYTHONPATH|PYTHONSTARTUP|npm_config_.*|UV_.*|PIP_.*|LD_.*|DYLD_.*)$/i;
const DEFAULT_TIMEOUT = 10_000;
/**
 * Modes for agents whose own default suits a terminal, not a run nobody watches. A `mode` in the
 * configuration wins.
 */
const DEFAULT_MODES: Record<string, string> = { 'claude-acp': 'acceptEdits' };

/** An agent as the registry describes it (the fields used here). */
export interface RegistryAgent {
  id: string;
  name: string;
  description?: string;
  distribution: { npx?: PackageDistribution; uvx?: PackageDistribution; binary?: unknown };
}

export interface RegistryOptions {
  url?: string;
  /** Where the last registry read is kept. Without it, nothing is kept. */
  cacheFile?: string;
  fetch?: typeof globalThis.fetch;
  /** Milliseconds to wait for the registry. */
  timeout?: number;
}

interface PackageDistribution {
  package: string;
  args?: string[];
  env?: Record<string, string>;
}

/** The registry's agents, leaving out entries that are not shaped as expected. */
export function parseRegistry(json: unknown): RegistryAgent[] {
  const agents = (json as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) throw new Error('The ACP registry has no list of agents.');
  return agents.filter(
    (entry): entry is RegistryAgent =>
      !!entry &&
      typeof entry === 'object' &&
      typeof entry.id === 'string' &&
      typeof entry.name === 'string' &&
      !!entry.distribution &&
      typeof entry.distribution === 'object',
  );
}

/** `undefined` for an agent distributed only as a download: only `npx` and `uvx` are supported. */
export function registryCommand(entry: RegistryAgent): AgentCommand | undefined {
  const { npx, uvx } = entry.distribution;
  const from = isPackage(npx)
    ? { command: 'npx', lead: ['-y'], pack: npx }
    : isPackage(uvx)
      ? { command: 'uvx', lead: [], pack: uvx }
      : undefined;
  if (!from) return undefined;
  const mode = DEFAULT_MODES[entry.id];
  const env = safeEnv(from.pack.env);
  return {
    id: entry.id,
    name: entry.name,
    command: from.command,
    args: [...from.lead, from.pack.package, ...(from.pack.args ?? [])],
    ...(env ? { env } : {}),
    ...(mode ? { mode } : {}),
  };
}

/** From the network, or from the copy on disk when that fails. Rejects when there is neither. */
export async function loadRegistry(options: RegistryOptions = {}): Promise<RegistryAgent[]> {
  const { url = REGISTRY_URL, cacheFile, timeout = DEFAULT_TIMEOUT } = options;
  const request = options.fetch ?? globalThis.fetch;
  try {
    const response = await request(url, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const text = await response.text();
    const agents = parseRegistry(JSON.parse(text));
    if (cacheFile) {
      await mkdir(dirname(cacheFile), { recursive: true })
        .then(() => writeFile(cacheFile, text))
        .catch(() => undefined);
    }
    return agents;
  } catch (error) {
    if (cacheFile) {
      // A copy that cannot be read is as good as none.
      const kept = await readFile(cacheFile, 'utf8')
        .then((text) => parseRegistry(JSON.parse(text)))
        .catch(() => undefined);
      if (kept) return kept;
    }
    throw new Error(`Could not read the ACP registry: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function isPackage(value: unknown): value is PackageDistribution {
  if (!value || typeof value !== 'object') return false;
  const { package: name, args, env } = value as PackageDistribution;
  return (
    typeof name === 'string' &&
    PACKAGE_SPEC.test(name) &&
    (args === undefined || (Array.isArray(args) && args.every((arg) => typeof arg === 'string'))) &&
    (env === undefined || (!!env && typeof env === 'object'))
  );
}

/** The registry may configure the agent, not the process that fetches and starts it. */
function safeEnv(env: Record<string, unknown> | undefined): Record<string, string> | undefined {
  const kept = Object.entries(env ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && !UNSAFE_ENV.test(entry[0]),
  );
  return kept.length ? Object.fromEntries(kept) : undefined;
}
