import type { RegistryAgent } from './registry';
import { registryCommand } from './registry';
import type { AgentCommand } from './types';

/** One entry of the addon's `agents` option, checked. */
/** Milliseconds after a failed read of the registry before it is tried again. */
const RETRY_AFTER = 30_000;

export type AgentEntry =
  | { kind: 'command'; agent: AgentCommand }
  /** An agent of the registry, by its id there, with what the project changes about it. */
  | { kind: 'registry'; id: string; name?: string; mode?: string; env?: Record<string, string> }
  /** Every agent of the registry that can be started. */
  | { kind: 'all' };

export interface AgentCatalog {
  /** The agents known so far, in the project's order; the first is the default. */
  agents(): readonly AgentCommand[];
  /** The agent with this id (the default without one), once everything that can be known is. */
  resolve(id: string | undefined): Promise<AgentCommand | undefined>;
  /** Calls `listener` when `agents()` changes. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface CatalogOptions {
  entries: readonly AgentEntry[];
  /** Reads the registry. Called once, and only when an entry needs it. */
  loadRegistry: () => Promise<RegistryAgent[]>;
  warn?: (message: string) => void;
}

export function createAgentCatalog({ entries, loadRegistry, warn = () => {} }: CatalogOptions): AgentCatalog {
  const listeners = new Set<() => void>();
  let agents = build(entries, undefined, () => {});

  const find = (id: string): AgentCommand | undefined => agents.find((agent) => agent.id === id);

  const needsRegistry = entries.some((entry) => entry.kind !== 'command');
  let reading: Promise<void> | undefined;
  let failedAt: number | undefined;

  /** Reads the registry once; after a failure, again when asked later. */
  const loaded = (): Promise<void> => {
    if (!needsRegistry) return Promise.resolve();
    const retry = failedAt !== undefined && Date.now() - failedAt >= RETRY_AFTER;
    if (reading && !retry) return reading;
    failedAt = undefined;
    reading = loadRegistry().then(
      (registry) => {
        agents = build(entries, registry, warn);
        for (const listener of listeners) listener();
      },
      (error: unknown) => {
        failedAt = Date.now();
        warn(`${error instanceof Error ? error.message : String(error)}. Agents from it are left out.`);
      },
    );
    return reading;
  };
  void loaded();

  return {
    agents: () => agents,
    async resolve(id) {
      // An agent already known does not wait for the registry, which can take seconds.
      const known = id === undefined ? (entries[0]?.kind === 'command' ? agents[0] : undefined) : find(id);
      if (known) return known;
      await loaded();
      return id === undefined ? agents[0] : find(id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** A catalog of commands that are known from the start. */
export function fixedCatalog(agents: readonly AgentCommand[]): AgentCatalog {
  return createAgentCatalog({
    entries: agents.map((agent) => ({ kind: 'command', agent })),
    loadRegistry: async () => [],
  });
}

function build(
  entries: readonly AgentEntry[],
  registry: readonly RegistryAgent[] | undefined,
  warn: (message: string) => void,
): AgentCommand[] {
  const agents: AgentCommand[] = [];
  const add = (agent: AgentCommand, explicit = true): void => {
    if (!agents.some((known) => known.id === agent.id)) agents.push(agent);
    else if (explicit) warn(`agents: "${agent.id}" is listed twice; the first one is used`);
  };
  // Ids the project lists itself keep their place, whatever "*" would add before them.
  const named = new Set(
    entries.flatMap((entry) =>
      entry.kind === 'command' ? [entry.agent.id] : entry.kind === 'registry' ? [entry.id] : [],
    ),
  );
  for (const entry of entries) {
    if (entry.kind === 'command') {
      add(entry.agent);
    } else if (!registry) {
      continue;
    } else if (entry.kind === 'all') {
      const rest = registry
        .filter((found) => !named.has(found.id))
        .flatMap((found) => registryCommand(found) ?? [])
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const agent of rest) add(agent, false);
    } else {
      const found = registry.find(({ id }) => id === entry.id);
      const command = found && registryCommand(found);
      if (!found) warn(`agents: the ACP registry has no agent "${entry.id}"`);
      else if (!command)
        warn(`agents: "${entry.id}" cannot be started with npx or uvx, which is all that is supported`);
      else {
        add({
          ...command,
          ...(entry.name ? { name: entry.name } : {}),
          ...(entry.mode ? { mode: entry.mode } : {}),
          ...(entry.env ? { env: { ...command.env, ...entry.env } } : {}),
        });
      }
    }
  }
  return agents;
}
