import { spawn } from 'node:child_process';

import { AgentError, connectAgent, stdioTransport } from './session';
import type { AgentCommand, AgentLink, AgentLinkHandlers } from './types';

/** Characters of the agent's stderr kept to explain a failed start. */
const STDERR_TAIL = 2000;
/** Generous: `npx` may be downloading the agent. */
export const START_TIMEOUT = 120_000;
/** With a shell, Node joins the arguments unquoted. */
const SHELL_SYNTAX = /[&|<>^%!"'`\r\n]/;

export interface StdioOptions {
  /** The agent's working directory. */
  cwd: string;
  clientInfo: { name: string; version: string };
  /** Ends the process at once when aborted, also while it is still starting. */
  signal?: AbortSignal;
}

/** Resolves once the agent has answered `initialize`. The process and the link end together. */
export async function startAgent(
  agent: AgentCommand,
  handlers: AgentLinkHandlers,
  { cwd, clientInfo, signal }: StdioOptions,
): Promise<AgentLink> {
  const shell = process.platform === 'win32';
  const unsafe = shell && [agent.command, ...(agent.args ?? [])].find((part) => SHELL_SYNTAX.test(part));
  if (unsafe) throw new AgentError(`Not starting ${agent.name}: "${unsafe}" has characters the shell would act on.`);
  const child = spawn(agent.command, agent.args ?? [], {
    cwd,
    env: { ...process.env, ...agent.env },
    stdio: ['pipe', 'pipe', 'pipe'],
    // `npx` and friends are .cmd files on Windows, which only a shell can run.
    shell,
  });

  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL);
  });
  // Synchronously: at process exit nothing that is awaited runs any more.
  const abort = (): void => void child.kill();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  child.once('exit', () => signal?.removeEventListener('abort', abort));
  // A write to an agent that has exited must not take the dev server down.
  child.stdin.on('error', () => {});

  let timer: ReturnType<typeof setTimeout> | undefined;
  const exited = new Promise<AgentError>((resolve) => {
    child.once('error', (error) =>
      resolve(new AgentError(`Could not start ${agent.name} (\`${agent.command}\`): ${error.message}`)),
    );
    child.once('exit', (code, signal) => {
      const how = signal ? `was stopped by ${signal}` : `exited with code ${code}`;
      // What it printed can hold secrets of this machine: it goes to the terminal, not to pages.
      const said = stderr.trim();
      if (said) console.error(`[addon-colab] ${agent.name} ${how} before it was ready:\n${said}`);
      resolve(
        new AgentError(
          `${agent.name} ${how} before it was ready.${said ? " Storybook's terminal has what it printed." : ''}`,
        ),
      );
    });
  });
  const late = new Promise<AgentError>((resolve) => {
    timer = setTimeout(
      () => resolve(new AgentError(`${agent.name} did not answer within ${START_TIMEOUT / 1000} seconds of starting.`)),
      START_TIMEOUT,
    );
  });

  const transport = stdioTransport(child.stdin, child.stdout);

  let link: AgentLink;
  try {
    const first = await Promise.race([
      connectAgent(transport, handlers, { clientInfo }),
      exited,
      late,
      // A process that dies closes its pipes first: wait a moment for the exit, which says why.
    ]).catch(async (error) => {
      throw await Promise.race([exited, new Promise<unknown>((resolve) => setTimeout(resolve, 1000, error))]);
    });
    if (first instanceof AgentError) throw first;
    link = first;
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  const kill = (): void => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  };
  child.once('exit', () => link.close());
  void link.closed.then(kill);
  return { ...link, close: () => (link.close(), kill()) };
}
