/**
 * Agent presence: which stories a coding agent is working on right now, as the dev server tells open
 * collection pages. Safe to import anywhere. Presence lives in the dev server's memory only (never in a
 * collection file); the server drops entries when they run out, so a page only shows what it is sent.
 */
import { type ChannelLike, decodeCollectionMessage, encodeCollectionMessage } from './channel';
import { ADDON_ID } from './constants';

/** Browser → server: a page opened and wants the current presence. The answer is a broadcast. */
export const AGENT_PRESENCE_REQUEST = `${ADDON_ID}/agent-presence-request`;
/** Server → browser, on every change: an encoded `AgentPresence[]` holding every current entry. */
export const AGENT_PRESENCE_CHANGED = `${ADDON_ID}/agent-presence-changed`;

/** An agent at one story. */
export interface AgentPresence {
  storyId: string;
  /** `done` only when the agent said so; an edit seen in a hot update just runs out. */
  state: 'working' | 'done';
  /** What it is doing, e.g. "Editing". */
  label: string;
  /**
   * The element it is working on, when the agent named one: a CSS selector under the story root. Only good for
   * the one element it matches; the page looks for the element itself otherwise.
   */
  selector?: string;
}

const isPresence = (value: unknown): value is AgentPresence => {
  const entry = value as Partial<AgentPresence> | null;
  return (
    !!entry &&
    typeof entry.storyId === 'string' &&
    typeof entry.label === 'string' &&
    (entry.selector === undefined || typeof entry.selector === 'string')
  );
};

/** Asks for the current presence and calls `listener` with it and every later change; returns an unsubscribe. */
export function followAgentPresence(
  channel: ChannelLike,
  listener: (presence: readonly AgentPresence[]) => void,
): () => void {
  const handler = (message: unknown) => {
    const presence = decodeCollectionMessage<unknown>(message);
    if (Array.isArray(presence)) listener(presence.filter(isPresence));
  };
  channel.on(AGENT_PRESENCE_CHANGED, handler);
  channel.emit(AGENT_PRESENCE_REQUEST);
  return () => channel.off(AGENT_PRESENCE_CHANGED, handler);
}

export const encodeAgentPresence = (presence: readonly AgentPresence[]): string => encodeCollectionMessage(presence);
