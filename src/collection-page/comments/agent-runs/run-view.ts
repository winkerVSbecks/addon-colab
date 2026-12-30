import type { AgentRun } from '../../../agent-runs';
import { isActiveRun } from '../../../agent-runs';
import type { Thread } from '../../../collection-file';
import { lastAuthor } from '../thread-list';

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

/** What a list of threads has going on with the agent, for the summary above them. */
export interface RunSummary {
  /** Open threads the user wrote last in, with no run waiting or working: what "Send all" sends. */
  sendable: string[];
  /** Threads with a run waiting or working. */
  active: Set<string>;
  /** Of `active`: threads whose agent asks the user for permission. */
  asking: Set<string>;
  /** Of `active`: runs the agent has started on (starting, working, or asking). */
  running: number;
  /** Of `active`: runs waiting for the agent to be free. */
  queued: number;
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

export function summarizeRuns(
  threads: readonly Thread[],
  runOf: (threadId: string) => AgentRun | undefined,
): RunSummary {
  const summary: RunSummary = { sendable: [], active: new Set(), asking: new Set(), running: 0, queued: 0 };
  for (const thread of threads) {
    const run = runOf(thread.id);
    if (run && isActiveRun(run)) {
      summary.active.add(thread.id);
      if (run.state === 'queued') summary.queued++;
      else summary.running++;
      if (run.state === 'needs_permission') summary.asking.add(thread.id);
    } else if (thread.status === 'open' && lastAuthor(thread) === 'user') {
      summary.sendable.push(thread.id);
    }
  }
  return summary;
}

/** "1 working · 2 queued", or what there is of it. */
export function summaryLabel({ running, queued, asking }: RunSummary): string {
  return [
    running - asking.size > 0 ? `${running - asking.size} working` : null,
    asking.size > 0 ? `${asking.size} to approve` : null,
    queued > 0 ? `${queued} queued` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
