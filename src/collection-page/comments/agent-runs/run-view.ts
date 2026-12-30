import type { AgentRun } from '../../../agent-runs';
import { isActiveRun } from '../../../agent-runs';
import type { Thread } from '../../../collection-file';

export interface RunView {
  /** A run is waiting or working: the thread shows its state in place of the Ask button. */
  active: boolean;
  /** A few words for the thread's row, e.g. "Agent working". Absent when there is nothing to say. */
  chip?: string;
  /** The sentence in the open thread. Absent when the run needs no mention (none, or one that ended well). */
  message?: string;
  /** What the agent is doing right now, under `message`. */
  detail?: string;
  /** The run can be stopped, and what the button says. */
  stop?: 'Stop' | 'Cancel';
  /** The thread can be sent (again), and what the button says. */
  ask?: 'Ask agent' | 'Try again' | 'Ask again';
  /** The agent waits for the user: it goes with what is waiting on them. */
  waiting: boolean;
}

/** `agent` is the agent's name, e.g. "Claude". */
export function runView(run: AgentRun | undefined, thread: Pick<Thread, 'status'>, agent = 'The agent'): RunView {
  const open = thread.status === 'open';
  if (!run) return { active: false, waiting: false, ask: open ? 'Ask agent' : undefined };
  switch (run.state) {
    case 'queued':
      return {
        active: true,
        waiting: false,
        chip: 'Queued',
        message: `Waiting for ${agent} to be free.`,
        stop: 'Cancel',
      };
    case 'starting':
      return { active: true, waiting: false, chip: 'Agent starting', message: `Starting ${agent}…`, stop: 'Stop' };
    case 'working':
      return {
        active: true,
        waiting: false,
        chip: 'Agent working',
        message: `${agent} is working on this.`,
        detail: run.activity,
        stop: 'Stop',
      };
    case 'needs_permission':
      return {
        active: true,
        waiting: true,
        chip: 'Needs approval',
        message: `${agent} asks before it goes on:`,
        detail: run.permission?.title,
        stop: 'Stop',
      };
    case 'failed':
      return {
        active: false,
        waiting: false,
        chip: 'Agent failed',
        message: `${agent} could not finish. ${run.error ?? ''}`.trim(),
        ask: open ? 'Try again' : undefined,
      };
    case 'stopped':
      return { active: false, waiting: false, message: `You stopped ${agent}.`, ask: open ? 'Ask again' : undefined };
    case 'done':
      return { active: false, waiting: false, ask: open ? 'Ask agent' : undefined };
  }
}

/** The runs of one collection that are waiting or working. */
export function activeRuns(runs: readonly AgentRun[], collectionId: string): AgentRun[] {
  return runs.filter((run) => run.collectionId === collectionId && isActiveRun(run));
}
