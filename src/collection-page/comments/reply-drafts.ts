import type { Thread } from '../../collection-file';
import type { DraftImage } from './message-images';

interface ReplyDraft {
  text: string;
  images?: DraftImage[];
  /** Undefined means the submitted buffer no longer owns the editor. */
  pending?: Promise<boolean | undefined>;
  replyId?: string;
  error?: string;
}

/** One of the user's messages being changed (`OwnMessage`). */
export interface MessageEdit {
  /** The thread's own id for its first message. */
  messageId: string;
  text: string;
  original: string;
  /** With these the message can go without words. */
  images?: Thread['images'];
  /** Where it was started, so a thread shown in the list and at its pin has one box. */
  view: 'row' | 'pin';
  busy?: boolean;
  error?: string;
}

// Match the store's reply ID format on both localhost and plain HTTP review hosts,
// where crypto.randomUUID() may be unavailable.
export function newReplyId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  return 'reply-' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// One preview document can cycle through many disposable page roots. Keep only occupied
// buffers here. Never persist unsent text to the collection, the manager or browser storage.
const previewDrafts = new Map<string, ReplyDraft>();
const previewEdits = new Map<string, MessageEdit>();

export function replyDraftsFor(id?: string, createdAt?: string) {
  // Standalone sidebar stories get their own private buffers.
  const entries = id ? previewDrafts : new Map<string, ReplyDraft>();
  const edits = id ? previewEdits : new Map<string, MessageEdit>();
  const key = (thread: Thread) => JSON.stringify([id, createdAt, thread.id, thread.createdAt]);
  return {
    get: (thread: Thread) => entries.get(key(thread)),
    set: (thread: Thread, draft: ReplyDraft) => entries.set(key(thread), draft),
    delete: (thread: Thread) => entries.delete(key(thread)),
    edits: {
      get: (thread: Thread) => edits.get(key(thread)),
      set: (thread: Thread, edit: MessageEdit) => edits.set(key(thread), edit),
      delete: (thread: Thread) => edits.delete(key(thread)),
    },
  };
}
export type ReplyDrafts = ReturnType<typeof replyDraftsFor>;
