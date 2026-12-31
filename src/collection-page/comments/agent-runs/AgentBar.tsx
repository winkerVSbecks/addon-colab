import React, { useState } from 'react';
import { styled } from 'storybook/theming/emotion';

import { SparkleIcon } from '../SparkleIcon';
import { type RunSummary, summaryLabel } from './run-view';
import type { AgentRuns } from './use-agent-runs';

export interface AgentBarProps {
  agents: AgentRuns;
  summary: RunSummary;
  /** The list shows only the threads the agent has. */
  narrowed: boolean;
  onNarrow: (narrowed: boolean) => void;
}

export function AgentBar({ agents, summary, narrowed, onNarrow }: AgentBarProps): React.JSX.Element | null {
  // Several threads at once can include ones that came with the collection file: ask before acting on them.
  const [confirming, setConfirming] = useState(false);
  if (!agents.enabled) return null;
  const busy = summary.active.size > 0;
  const count = summary.sendable.length;
  const pick = agents.choices.length > 1;
  if (!busy && count === 0 && !pick) return null;
  const name = agents.agentName();
  const send = (): void => (count > 1 ? setConfirming(true) : agents.ask(summary.sendable));
  const picker = pick && (
    <Picker
      aria-label="Agent to send threads to"
      title="Agent to send threads to"
      data-colab-agent-picker=""
      value={agents.chosen}
      onChange={(event) => agents.choose(event.target.value)}
    >
      {agents.choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.name}
        </option>
      ))}
    </Picker>
  );
  return (
    <Bar data-colab-agent-runs-bar="">
      {busy && (
        <BarButton
          type="button"
          aria-pressed={narrowed}
          title={narrowed ? 'Show all threads' : `Show only the threads ${name} has`}
          data-colab-agent-summary=""
          data-summary=""
          onClick={() => onNarrow(!narrowed)}
        >
          <SparkleIcon size={14} aria-hidden style={{ flex: 'none' }} />
          <span role="status">{summaryLabel(summary)}</span>
        </BarButton>
      )}
      {!busy && count > 0 && (
        <BarButton
          type="button"
          title={`${name} works on ${count === 1 ? 'the thread' : 'each of the threads'} you wrote last in, one at a time, and replies there`}
          aria-label={`Send ${count} to ${name}`}
          data-colab-agent-send-all={count}
          data-summary={pick ? undefined : ''}
          onClick={send}
        >
          <SparkleIcon size={14} aria-hidden style={{ flex: 'none' }} />
          <span>{pick ? `Send ${count} to` : `Send ${count} to ${name}`}</span>
        </BarButton>
      )}
      {!busy && count === 0 && (
        <Label>
          <SparkleIcon size={14} aria-hidden style={{ flex: 'none' }} />
          Agent
        </Label>
      )}
      {!busy && picker}
      {busy && count > 0 && (
        <BarButton type="button" data-plain="" data-colab-agent-send-all={count} onClick={send}>
          Send {count} more
        </BarButton>
      )}
      {busy && picker}
      {busy && (
        <BarButton type="button" data-plain="" data-colab-agent-stop-all="" onClick={() => agents.stopAll()}>
          Stop all
        </BarButton>
      )}
      {confirming && count > 1 && (
        <Line role="group" aria-label="Confirm sending" data-colab-agent-confirm="">
          <Label style={{ whiteSpace: 'normal' }}>
            {name} will act on what these {count} threads say.
          </Label>
          <span style={{ flex: 1 }} />
          <BarButton
            type="button"
            data-colab-agent-confirm-send=""
            onClick={() => {
              setConfirming(false);
              agents.ask(summary.sendable);
            }}
          >
            Send
          </BarButton>
          <BarButton type="button" data-plain="" onClick={() => setConfirming(false)}>
            Cancel
          </BarButton>
        </Line>
      )}
      {agents.sendError && (
        <Label role="alert" data-colab-agent-send-error="" style={{ flexBasis: '100%', whiteSpace: 'normal' }}>
          Could not send: {agents.sendError}
        </Label>
      )}
    </Bar>
  );
}

const Bar = styled.div(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  // The summary keeps its words; what does not fit beside it goes under it.
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: 4,
  minHeight: 36,
  padding: '4px 8px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  fontSize: 12,
  lineHeight: '16px',
}));

const Line = styled.div({ display: 'flex', alignItems: 'center', gap: 4, flexBasis: '100%', minHeight: 28 });

const BarButton = styled.button(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  maxWidth: '100%',
  minHeight: 28,
  padding: '4px 8px',
  borderRadius: 4,
  border: 0,
  background: 'transparent',
  color: theme.base === 'dark' ? '#c9a6f5' : '#6f2cac',
  font: 'inherit',
  fontWeight: 700,
  textAlign: 'left',
  cursor: 'pointer',
  '& > span': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '&:hover': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
  '&[aria-pressed="true"]': { background: theme.base === 'dark' ? 'hsl(270 30% 24%)' : 'hsl(270 60% 95%)' },
  '&[data-summary]': { marginRight: 'auto' },
  '&[data-plain]': { color: 'inherit' },
}));

const Label = styled.span(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '4px 0 4px 8px',
  color: theme.base === 'dark' ? '#c9a6f5' : '#6f2cac',
  fontWeight: 700,
}));

const Picker = styled.select(({ theme }) => ({
  minWidth: 0,
  maxWidth: 150,
  minHeight: 28,
  marginRight: 'auto',
  padding: '2px 4px',
  borderRadius: 4,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.background.content,
  color: 'inherit',
  font: 'inherit',
  fontWeight: 700,
  textOverflow: 'ellipsis',
  cursor: 'pointer',
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -1 },
}));
