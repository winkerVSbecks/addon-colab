import React from 'react';
import { keyframes, styled } from 'storybook/theming/emotion';

import type { Thread } from '../../../collection-file';
import { SparkleIcon } from '../SparkleIcon';
import { AgentActivityToggle } from './AgentTranscript';
import { runView } from './run-view';
import type { AgentRuns } from './use-agent-runs';

const AGENT_COLOR = { light: '#6f2cac', dark: '#c9a6f5' };

/** What a thread's row takes from its agent run. */
export interface AgentRowParts {
  /** The words for `ThreadRow`'s `note`. */
  chip: string | undefined;
  /** Goes in `ThreadRow`'s `extra`. */
  status: React.ReactNode;
  actions: React.ReactNode;
  actionsShown: boolean;
}

interface PartProps {
  thread: Thread;
  agents: AgentRuns;
}

/** Beside Resolve. Renders nothing when this Storybook runs no agents. */
export function AgentRunAction({ thread, agents }: PartProps): React.JSX.Element | null {
  if (!agents.enabled) return null;
  const run = agents.runOf(thread.id);
  const view = runView(run, thread, agents.agentName(run));
  if (view.active) {
    return (
      <Busy
        role="img"
        aria-label={view.chip}
        title={view.chip}
        data-colab-agent-run={run!.state}
        data-waiting={view.waiting ? '' : undefined}
      >
        {view.waiting ? <SparkleIcon size={14} /> : <Spinner />}
      </Busy>
    );
  }
  if (!view.ask) return null;
  const label = `${view.ask}: ${agents.agentName()} works on this thread and replies here`;
  return (
    <Ask type="button" aria-label={label} title={label} data-colab-agent-ask="" onClick={() => agents.ask([thread.id])}>
      <SparkleIcon size={14} aria-hidden />
    </Ask>
  );
}

/** In the open thread. Renders nothing when there is nothing to say. */
export function AgentRunStatus({
  thread,
  agents,
  popup = false,
}: PartProps & { popup?: boolean }): React.JSX.Element | null {
  if (!agents.enabled) return null;
  const run = agents.runOf(thread.id);
  const view = runView(run, thread, agents.agentName(run));
  const error = agents.errorOf(thread.id);
  if (!view.message && !error) return null;
  const ask = run?.state === 'needs_permission' ? run.permission : undefined;
  const options = ask?.options ?? [];
  return (
    <Box role="status" data-colab-agent-status={run?.state ?? 'error'} data-popup={popup ? '' : undefined}>
      {view.message && <div>{view.message}</div>}
      {view.detail && <div data-detail="">{view.detail}</div>}
      {ask?.detail && (
        <code data-colab-agent-ask-detail="" title={ask.kind}>
          {ask.detail}
        </code>
      )}
      {error && <div data-detail="">{error}</div>}
      {(options.length > 0 || view.stop || (run && view.ask)) && (
        <div data-buttons="">
          {options.map((option) => (
            <Choice
              key={option.optionId}
              type="button"
              data-primary={option.kind === 'allow_once' ? '' : undefined}
              onClick={() => agents.answer(run!, option.optionId)}
            >
              {option.name}
            </Choice>
          ))}
          {view.stop && (
            <Choice type="button" data-colab-agent-stop="" onClick={() => agents.stop(run!)}>
              {view.stop}
            </Choice>
          )}
          {run && view.ask && (
            <Choice type="button" onClick={() => agents.ask([thread.id])}>
              {view.ask}
            </Choice>
          )}
        </div>
      )}
    </Box>
  );
}

export function agentRowParts(thread: Thread, agents: AgentRuns, readOnly = false): AgentRowParts {
  if (!agents.enabled) return { chip: undefined, status: null, actions: undefined, actionsShown: false };
  const view = runView(agents.runOf(thread.id), thread);
  return {
    chip: view.chip,
    status: (
      <>
        <AgentRunStatus thread={thread} agents={agents} />
        <AgentActivityToggle agents={agents} threadId={thread.id} />
      </>
    ),
    actions: !readOnly && (view.active || view.ask) ? <AgentRunAction thread={thread} agents={agents} /> : undefined,
    actionsShown: view.active,
  };
}

const spin = keyframes({ to: { transform: 'rotate(360deg)' } });

const Spinner = styled.span({
  width: 10,
  height: 10,
  flex: 'none',
  borderRadius: '50%',
  border: '2px solid currentColor',
  borderTopColor: 'transparent',
  animation: `${spin} 0.9s linear infinite`,
  '@media (prefers-reduced-motion: reduce)': { animation: 'none', borderTopColor: 'currentColor', opacity: 0.6 },
});

const Ask = styled.button(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  minWidth: 28,
  minHeight: 28,
  padding: '6px 7px',
  borderRadius: 4,
  border: 0,
  background: 'transparent',
  color: theme.base === 'dark' ? AGENT_COLOR.dark : AGENT_COLOR.light,
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  lineHeight: '16px',
  cursor: 'pointer',
  '&:hover': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
}));

const Busy = styled.span(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  color: theme.base === 'dark' ? AGENT_COLOR.dark : AGENT_COLOR.light,
  '&[data-waiting]': { color: theme.base === 'dark' ? '#ffb86b' : '#a0500a' },
}));

const Box = styled.div(({ theme }) => ({
  margin: '0 8px 8px 36px',
  padding: '8px 10px',
  borderRadius: 6,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.background.app,
  fontSize: 13,
  lineHeight: '18px',
  overflowWrap: 'anywhere',
  '&[data-popup]': { margin: '0 0 8px' },
  '& [data-detail]': { marginTop: 2, color: 'var(--muted)', fontSize: 12, lineHeight: '16px' },
  '& [data-buttons]': { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  '& code': {
    display: 'block',
    marginTop: 4,
    fontFamily: theme.typography.fonts.mono,
    fontSize: 11,
    lineHeight: '16px',
    overflowWrap: 'anywhere',
    whiteSpace: 'pre-wrap',
  },
}));

const Choice = styled.button(({ theme }) => ({
  minHeight: 28,
  padding: '4px 10px',
  borderRadius: 4,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.background.content,
  color: 'inherit',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
  '&:hover': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: 1 },
  '&[data-primary]': { borderColor: 'transparent', background: '#0069e0', color: '#fff' },
  '&[data-primary]:hover': { background: '#0058bd' },
}));
