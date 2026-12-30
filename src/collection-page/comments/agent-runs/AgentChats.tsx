import React, { useState } from 'react';
import { styled } from 'storybook/theming/emotion';

import { type AgentRun, isActiveRun } from '../../../agent-runs';
import type { Thread } from '../../../collection-file';
import { AgentRunStatus } from './AgentRunParts';
import { AgentTranscript } from './AgentTranscript';
import { runView } from './run-view';
import type { AgentRuns } from './use-agent-runs';

const STATE_WORDS: Record<AgentRun['state'], string> = {
  queued: 'Queued',
  starting: 'Starting',
  working: 'Working',
  needs_permission: 'Needs approval',
  done: 'Finished',
  stopped: 'Stopped',
  failed: 'Failed',
};

/** A chat with the agent: the latest runs that share it, one per thread, in the order sent. */
export interface Chat {
  id: string;
  runs: AgentRun[];
}

export interface AgentChatsProps {
  agents: AgentRuns;
  threads: readonly Thread[];
  /** Shows the thread a chat is about. */
  onOpenThread: (threadId: string) => void;
}

/** Chats going on first, in the order the agent takes them; then the others, latest first. */
export function chatOrder(runs: readonly AgentRun[]): Chat[] {
  const chats = new Map<string, Chat>();
  for (const run of runs) {
    const chat = chats.get(run.chatId) ?? { id: run.chatId, runs: [] };
    chats.set(run.chatId, chat);
    chat.runs.push(run);
  }
  // A chat is as far along as its run that is still going, or else the one that ended last.
  for (const chat of chats.values()) {
    chat.runs.sort(
      (a, b) => Number(isActiveRun(b)) - Number(isActiveRun(a)) || (b.endedAt ?? '').localeCompare(a.endedAt ?? ''),
    );
  }
  const all = [...chats.values()];
  const lead = (chat: Chat): AgentRun => chat.runs[0]!;
  const active = all.filter((chat) => isActiveRun(lead(chat)));
  const ended = all
    .filter((chat) => !isActiveRun(lead(chat)))
    .sort((a, b) => (lead(b).endedAt ?? '').localeCompare(lead(a).endedAt ?? ''));
  return [
    ...active.filter((chat) => lead(chat).state !== 'queued'),
    ...active.filter((chat) => lead(chat).state === 'queued'),
    ...ended,
  ];
}

export function AgentChats({ agents, threads, onOpenThread }: AgentChatsProps): React.JSX.Element {
  const chats = chatOrder(agents.runs);
  // The chat that is going on is open until another is chosen.
  const [chosen, setChosen] = useState<string | null>();
  const going = chats.find(({ runs }) => isActiveRun(runs[0]!) && runs[0]!.state !== 'queued');
  const open = chosen === undefined ? going?.id : chosen;
  if (chats.length === 0) {
    return <Empty data-colab-agent-chats="">No chats yet. Send a thread to the agent and its chat shows here.</Empty>;
  }
  return (
    <Chats data-colab-agent-chats="" aria-label="Agent chats">
      {chats.map(({ id, runs }) => {
        const run = runs[0]!;
        const about = runs.map((entry) => threads.find((thread) => thread.id === entry.threadId));
        const first = about.find((thread) => thread !== undefined);
        const expanded = open === id;
        const view = first && runView(run, first, agents.agentName(run));
        const excerpt =
          runs.length > 1
            ? `${runs.length} threads: ${first?.body ?? ''}`
            : (first?.body ?? 'A thread that was removed');
        return (
          <Chat key={id} data-colab-agent-chat={run.state}>
            <Summary type="button" aria-expanded={expanded} onClick={() => setChosen(expanded ? null : id)}>
              <b>{agents.agentName(run)}</b>
              <span data-state="">{STATE_WORDS[run.state]}</span>
              <span data-excerpt="">{excerpt}</span>
            </Summary>
            {expanded && (
              <div data-body="">
                {first && view?.active && <AgentRunStatus thread={first} agents={agents} />}
                <AgentTranscript agents={agents} run={run} />
                {about.map(
                  (thread) =>
                    thread && (
                      <Link key={thread.id} type="button" title={thread.body} onClick={() => onOpenThread(thread.id)}>
                        {runs.length > 1 ? `Open “${thread.body}”` : 'Open thread'}
                      </Link>
                    ),
                )}
              </div>
            )}
          </Chat>
        );
      })}
    </Chats>
  );
}

const Chats = styled.ul({ listStyle: 'none', margin: 0, padding: '4px 8px 8px' });

const Chat = styled.li(({ theme }) => ({
  margin: '4px 0',
  borderRadius: 6,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.background.content,
  '& > [data-body]': { padding: '0 10px 10px' },
  // The status box is laid out for a thread row.
  '& [data-colab-agent-status]': { margin: '0 0 8px' },
}));

const Summary = styled.button({
  display: 'grid',
  gridTemplateColumns: '1fr auto',
  gap: '2px 8px',
  width: '100%',
  padding: '8px 10px',
  border: 0,
  borderRadius: 6,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontSize: 13,
  lineHeight: '18px',
  textAlign: 'left',
  cursor: 'pointer',
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
  '& [data-excerpt]': { gridColumn: '1 / -1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '& [data-state]': { fontSize: 12, color: 'var(--muted)' },
});

const Link = styled.button(({ theme }) => ({
  display: 'block',
  maxWidth: '100%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minHeight: 28,
  marginTop: 8,
  padding: '4px 10px',
  borderRadius: 4,
  border: `1px solid ${theme.appBorderColor}`,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: 1 },
}));

const Empty = styled.div({ padding: '24px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: 13 });
