import React, { useEffect, useState } from 'react';
import { styled } from 'storybook/theming/emotion';

import { type AgentRun, type TranscriptEntry, isActiveRun } from '../../../agent-runs';
import type { AgentRuns } from './use-agent-runs';

/** A chat that is going on is read again this often, for the words the agent is still writing. */
const REFRESH_MS = 1000;

const SPOKEN: Record<TranscriptEntry['kind'], string> = {
  sent: '',
  message: 'Agent said: ',
  tool: 'Agent used: ',
  permission: '',
  end: '',
};

export interface TranscriptState {
  entries: TranscriptEntry[] | undefined;
  error: string | undefined;
}

export interface AgentTranscriptProps {
  agents: AgentRuns;
  run: AgentRun | undefined;
}

export interface AgentActivityProps {
  agents: AgentRuns;
  threadId: string;
}

/** Reads only while `shown`. `entries` is `undefined` until first read. */
export function useTranscript(agents: AgentRuns, run: AgentRun | undefined, shown: boolean): TranscriptState {
  const [entries, setEntries] = useState<TranscriptEntry[]>();
  const [error, setError] = useState<string>();
  const threadId = run?.threadId;
  const live = !!run && isActiveRun(run) && run.state !== 'queued';
  const stamp = run ? `${run.id}:${run.steps ?? 0}:${run.state}` : '';
  useEffect(() => {
    if (!shown || !threadId) return;
    let stale = false;
    const read = (): Promise<unknown> =>
      agents.transcript(threadId).then(
        (read) => {
          if (stale) return;
          setEntries(read);
          setError(undefined);
        },
        (failure: unknown) => !stale && setError(failure instanceof Error ? failure.message : String(failure)),
      );
    void read();
    const timer = live ? setInterval(read, REFRESH_MS) : undefined;
    return () => {
      stale = true;
      clearInterval(timer);
    };
    // Not on `agents`, which changes with every run of the collection: `stamp` says when this chat did.
  }, [shown, threadId, stamp, live]);
  return { entries, error };
}

export function AgentTranscript({ agents, run }: AgentTranscriptProps): React.JSX.Element {
  const { entries, error } = useTranscript(agents, run, true);
  if (error) return <Note>Could not read the chat: {error}</Note>;
  if (!entries) return <Note>Reading the chat…</Note>;
  if (entries.length === 0) return <Note>Nothing has happened in this chat yet.</Note>;
  return (
    <List data-colab-agent-transcript="" aria-label="Chat with the agent">
      {entries.map((entry, index) => (
        <li key={index}>
          <time dateTime={entry.at}>{time(entry.at)}</time>
          <span data-kind={entry.kind}>
            <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
              {SPOKEN[entry.kind]}
            </span>
            {entry.text}
          </span>
        </li>
      ))}
    </List>
  );
}

/** In the open thread: a line that opens the thread's chat with the agent. Nothing when it has had none. */
export function AgentActivityToggle({ agents, threadId }: AgentActivityProps): React.JSX.Element | null {
  const [shown, setShown] = useState(false);
  const run = agents.runOf(threadId);
  if (!agents.enabled || !run || run.state === 'queued') return null;
  return (
    <Wrap>
      <Toggle type="button" aria-expanded={shown} data-colab-agent-activity="" onClick={() => setShown(!shown)}>
        {shown ? 'Hide agent activity' : 'Show agent activity'}
      </Toggle>
      {shown && <AgentTranscript agents={agents} run={run} />}
    </Wrap>
  );
}

const List = styled.ol(({ theme }) => ({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  fontSize: 12,
  lineHeight: '17px',
  overflowWrap: 'anywhere',
  '& li': { display: 'grid', gridTemplateColumns: '40px 1fr', gap: 6 },
  '& time': { color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' },
  '& [data-kind="message"]': { whiteSpace: 'pre-wrap' },
  '& [data-kind="tool"]': { fontFamily: theme.typography.fonts.mono, fontSize: 11 },
  '& [data-kind="sent"], & [data-kind="end"], & [data-kind="permission"]': { color: 'var(--muted)' },
  '& [data-kind="permission"]': { fontStyle: 'italic' },
}));

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

const Note = styled.div({ fontSize: 12, lineHeight: '17px', color: 'var(--muted)' });

const Toggle = styled.button(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  minHeight: 24,
  padding: '2px 6px',
  marginLeft: -6,
  borderRadius: 4,
  border: 0,
  background: 'transparent',
  color: 'var(--muted)',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
  '&:hover': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
}));

const Wrap = styled.div({
  margin: '0 8px 8px 36px',
  '& > [data-colab-agent-transcript], & > div': { marginTop: 6 },
});
