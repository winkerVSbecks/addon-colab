/**
 * Whether an agent gets comments as they are sent, and the Batch switch that holds them back to send together.
 * Shown over the thread lists; the box a new thread is written in has the short version (`AgentNote`). Both
 * show nothing without an inbox, or while the dev server has not said anything (see `agent-inbox.ts`).
 */
import React, { createContext, useContext, useSyncExternalStore } from 'react';

import { Button, Form } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

import { type AgentInbox, type AgentInboxView, deliveryLabel } from '../../agent-inbox';
import { Muted } from './thread-ui';

export const AgentInboxContext = createContext<AgentInbox | null>(null);

const never = () => () => {};
const nothing = () => null;

export function useInboxState(inbox: AgentInbox | null): AgentInboxView | null {
  return useSyncExternalStore(inbox?.subscribe ?? never, inbox?.getState ?? nothing, nothing);
}

/** What to say about a thread's last comment on its way to the agent, if anything. */
export function useDelivery() {
  const state = useInboxState(useContext(AgentInboxContext));
  return (collectionId: string, threadId: string) => deliveryLabel(state, collectionId, threadId);
}

/** The same for one thread, in the card at its pin. */
export function DeliveryNote({ collectionId, threadId }: { collectionId: string; threadId: string }) {
  const label = useDelivery()(collectionId, threadId);
  return label ? <Muted data-colab-delivery="">{label}</Muted> : null;
}

const AGENT_LABELS: Record<AgentInboxView['agent'], string> = {
  listening: 'Agent listening',
  working: 'Agent working',
  away: 'No agent listening',
};
const AGENT_TITLES: Record<AgentInboxView['agent'], string> = {
  listening: 'Your agent gets each comment as you send it',
  working: 'Your agent has your comments. New ones wait until it is ready for more',
  away: 'Comments wait here until an agent listens or you ask it to read them',
};

const Bar = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '0 8px',
  minHeight: 36,
  padding: '2px 12px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  fontSize: theme.typography.size.s1,
  '& label': { display: 'flex', alignItems: 'center', gap: 6, minHeight: 32, marginLeft: 'auto', cursor: 'pointer' },
  '& input': { margin: 0 },
}));

/** The agent's status in one mark, in the bar and beside the short version. */
const Dot = styled.span(({ theme }) => ({
  flex: 'none',
  width: 8,
  height: 8,
  borderRadius: '50%',
  boxSizing: 'border-box',
  border: `1.5px solid ${theme.textMutedColor}`,
  '&[data-agent="listening"]': { borderColor: theme.color.positive, background: theme.color.positive },
  '&[data-agent="working"]': { borderColor: theme.color.purple, background: theme.color.purple },
}));

const Failure = styled.div({ flex: '1 0 100%', paddingBottom: 6 });

export function AgentBar() {
  const inbox = useContext(AgentInboxContext);
  const state = useInboxState(inbox);
  if (!inbox || !state) return null;
  const { agent, batching, held, error } = state;
  return (
    <Bar data-colab-agent-bar={agent}>
      <Dot data-agent={agent} aria-hidden />
      <span role="status" title={AGENT_TITLES[agent]}>
        {AGENT_LABELS[agent]}
      </span>
      <label title="Hold comments and send them together. Turning it off sends what is held">
        <Form.Checkbox
          role="switch"
          checked={batching}
          data-colab-batch=""
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => inbox.setBatching(event.target.checked)}
        />
        Batch
      </label>
      {held > 0 && (
        <Button variant="solid" size="small" ariaLabel={false} data-colab-send-batch="" onClick={inbox.flush}>
          Send {held}
        </Button>
      )}
      {error && <Failure role="alert">{error}</Failure>}
    </Bar>
  );
}

/** What happens to a comment sent now. */
export function AgentNote() {
  const state = useInboxState(useContext(AgentInboxContext));
  if (!state) return null;
  if (state.batching) return <Muted data-colab-agent-note="">Batch is on: held until you send it</Muted>;
  return (
    <Muted data-colab-agent-note={state.agent} title={AGENT_TITLES[state.agent]}>
      <Dot data-agent={state.agent} aria-hidden style={{ display: 'inline-block', marginRight: 6 }} />
      {AGENT_LABELS[state.agent]}
    </Muted>
  );
}
