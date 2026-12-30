/**
 * Answering a thread over the collection channel: shared by the collection page (`use-threads.ts`) and the
 * Comments panel on story pages (`manager/story-threads.ts`), so both save the same way.
 */
import { agentInbox } from '../../agent-inbox';
import { type ChannelLike, CollectionRequestError, requestCollection, saveTimeout } from '../../channel';
import { type DraftImage, imageInputs } from './message-images';

/**
 * Saves the user's reply and sends it to the agent; rejects when the save is not confirmed. A lost answer can follow a write that
 * worked, so send the same `replyId` again when retrying: the store then keeps one reply.
 */
export async function saveReply(
  channel: ChannelLike,
  collectionId: string,
  threadId: string,
  body: string,
  replyId?: string,
  images?: readonly DraftImage[],
): Promise<true> {
  await requestCollection(
    channel,
    'addReply',
    { collectionId, threadId, replyId, reply: { author: 'user', body: body.trim(), ...imageInputs(images) } },
    saveTimeout(images),
  );
  agentInbox(channel).send(collectionId, threadId);
  return true;
}

/** Resolves or reopens a thread; on failure rejects with a message to show. Safe to repeat. */
export async function saveThreadStatus(
  channel: ChannelLike,
  collectionId: string,
  threadId: string,
  op: 'resolveThread' | 'reopenThread',
): Promise<void> {
  try {
    await requestCollection(channel, op, { collectionId, threadId });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Couldn't ${op === 'resolveThread' ? 'resolve' : 'reopen'} the thread: ${reason}`);
  }
}

/** Changes the text of one of the user's messages; rejects with a message to show. Safe to repeat. */
export async function saveMessage(
  channel: ChannelLike,
  collectionId: string,
  threadId: string,
  messageId: string,
  body: string,
): Promise<true> {
  try {
    await requestCollection(channel, 'editMessage', { collectionId, threadId, messageId, author: 'user', body });
    return true;
  } catch (error) {
    throw new Error(`Couldn't save the change: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Deletes one of the user's messages: a reply, or with the first message its whole thread. Rejects with a
 * message to show. One that is already gone counts as deleted.
 */
export async function removeMessage(
  channel: ChannelLike,
  collectionId: string,
  threadId: string,
  messageId: string,
): Promise<true> {
  try {
    await requestCollection(channel, 'deleteMessage', { collectionId, threadId, messageId, author: 'user' });
    return true;
  } catch (error) {
    if (error instanceof CollectionRequestError && error.code === 'NOT_FOUND') return true;
    throw new Error(`Couldn't delete the comment: ${error instanceof Error ? error.message : String(error)}`);
  }
}
