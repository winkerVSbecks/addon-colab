/**
 * The Comments panel on story pages: the threads about the story from every collection, grouped by
 * collection, to read, answer, resolve and reopen. The rows are the collection page's own (`ThreadRow`).
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Badge, Button, Form, ToggleButton } from 'storybook/internal/components';
import { CommentAddIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { collectionLink } from '../colab-links';
import type { StoryInCollection, Thread } from '../collection-file';
import { AgentBar, useDelivery } from '../collection-page/comments/AgentBar';
import { describeTarget, sortComments } from '../collection-page/comments/comment-pins';
import { replyDraftsFor } from '../collection-page/comments/reply-drafts';
import { openCountLabel } from '../collection-page/comments/thread-list';
import { revealInList, useMinuteTick } from '../collection-page/comments/thread-ui';
import { RepinPrompt } from '../collection-page/comments/RepinPrompt';
import { type LinkActions, LinkProvider, commentLabel, linkKind } from '../collection-page/comments/MessageText';
import { ImagesIn } from '../collection-page/comments/message-images';
import { messageWords } from '../comment-images';
import { ThreadRow } from '../collection-page/comments/ThreadRow';
import { type AgentRuns, NO_AGENTS, agentRowParts } from '../collection-page/comments/agent-runs';
import type { FrameSelectionAnswer } from '../frame-selection';
import { MARK_COLORS } from './mark-style';
import type { StoryCommenting, StoryCommentingState } from './story-commenting';
import type { StoryMarks, StoryMarksState } from './story-marks';
import { type StoryThreads, type StoryThreadsState, type ThreadRef, openThreadCount, threadKey } from './story-threads';

const Root = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  minHeight: 0,
  containerType: 'inline-size',
  background: theme.background.content,
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
  lineHeight: '20px',
}));

const List = styled.div({
  flex: '1 1 auto',
  minHeight: 0,
  overflowY: 'auto',
  overflowAnchor: 'none',
  outline: 'none',
});

const Note = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '8px 12px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  color: theme.textMutedColor,
  '&[role="alert"]': { color: theme.color.defaultText, boxShadow: `inset 3px 0 ${theme.color.negative}` },
}));

const NoteActions = styled.span({ flex: 'none', display: 'flex', gap: 4 });

const Header = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  minHeight: 36,
  padding: '0 12px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  fontSize: theme.typography.size.s1,
  '& label': { display: 'flex', alignItems: 'center', gap: 6, minHeight: 32, marginLeft: 'auto', cursor: 'pointer' },
  '& button': { marginLeft: -8 },
  '& input': { margin: 0 },
}));

/** The number on the thread's mark, in the mark's colours: those of the story, not of Storybook's theme. */
const MarkNumber = styled.span({
  display: 'inline-block',
  minWidth: 16,
  marginRight: 6,
  padding: '0 4px',
  boxSizing: 'border-box',
  borderRadius: 8,
  fontSize: 10,
  fontWeight: 700,
  textAlign: 'center',
});
const markColors = (dark: boolean) => {
  const { accent, ink } = MARK_COLORS[dark ? 'dark' : 'light'];
  return { background: accent, color: ink };
};

const GroupHead = styled.div(({ theme }) => ({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '4px 8px 4px 12px',
  background: theme.background.content,
  color: theme.textMutedColor,
  fontSize: theme.typography.size.s1,
  '& h3': {
    minWidth: 0,
    margin: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 'inherit',
    fontWeight: theme.typography.weight.bold,
    color: theme.color.defaultText,
  },
  '& > span': { flex: 'none', fontVariantNumeric: 'tabular-nums' },
  '& > button': { flex: 'none', marginLeft: 'auto' },
  '@container (max-width: 300px)': { '& > span': { display: 'none' } },
}));

const Removed = styled.p(({ theme }) => ({
  margin: 0,
  padding: '0 12px 4px',
  fontSize: theme.typography.size.s1,
  lineHeight: '16px',
  color: theme.textMutedColor,
}));

const Threads = styled.ul({
  listStyle: 'none',
  margin: 0,
  padding: '0 14px 6px',
  // Lines of a message stay readable when the panel runs along the bottom of the window.
  maxWidth: 760,
  '@container (max-width: 320px)': { paddingInline: 8 },
});

const Empty = styled.div(({ theme }) => ({
  padding: '24px 16px',
  textAlign: 'center',
  color: theme.textMutedColor,
  '& strong': { display: 'block', marginBottom: 4, color: theme.color.defaultText },
  '& > div': { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 12 },
}));

export interface CommentsPanelProps
  extends Pick<StoryThreads, 'select' | 'reply' | 'editMessage' | 'deleteMessage' | 'setStatus' | 'reload'> {
  state: StoryThreadsState;
  /** Threads can be read, not answered, resolved or reopened (a static build). */
  readOnly?: boolean;
  /** The story is from a composed Storybook (a ref): no collection here has it, and none can get a comment on it. */
  composed?: boolean;
  /** Opens a story, or a docs page, that a comment links to. */
  onOpenStory?: (storyId: string) => void;
  /** Names an entry of Storybook's index. */
  storyName?: (storyId: string) => string | undefined;
  /** Opens a collection on a thread, or with the story's frame selected. */
  onOpenCollection: (target: FrameSelectionAnswer) => void;
  /** The threads' marks on the story, with the switch that shows them. Without it, no switch. */
  marks?: StoryMarksState & Pick<StoryMarks, 'setShow'>;
  /** Starting a thread about the story. Without it, threads can only be answered. */
  commenting?: Pick<StoryCommentingState, 'picking' | 'saved'> & {
    /** An unsent comment, kept with its pin on the story. */
    draft: { label: string } | null;
    /** A comment is being written over the story (its box is open, or its pin is there): no hint to pick. */
    writing?: boolean;
  } & Pick<StoryCommenting, 'toggle' | 'resumeDraft' | 'discardDraft' | 'dismissSaved'> &
    /** Re-pinning a thread whose element is not found. Without `repin`, no Re-pin. */
    Partial<
      Pick<StoryCommentingState, 'repinning' | 'repinError'> & Pick<StoryCommenting, 'repin' | 'dismissRepinError'>
    >;
  /** Unsent replies, per collection. */
  draftsFor?: typeof replyDraftsFor;
  /** Each collection's agent runs, when this Storybook can run an agent on a thread. */
  agentsFor?: (collectionId: string) => AgentRuns;
}

const aboutThread = ({ anchor }: Thread) =>
  anchor.type === 'element' ? describeTarget(anchor.target) : 'The whole story';

type GroupProps = Omit<CommentsPanelProps, 'state' | 'reload' | 'commenting'> & {
  collection: StoryInCollection;
  selectedId: string | null;
  /** Re-pins a thread whose element is not found (see `StoryCommenting.repin`). Without it, no Re-pin. */
  onRepin?: (thread: ThreadRef) => void;
};

function CollectionThreads({
  collection,
  selectedId,
  readOnly = false,
  select,
  reply,
  editMessage,
  deleteMessage,
  setStatus,
  onOpenCollection,
  marks,
  onRepin,
  draftsFor = replyDraftsFor,
  agentsFor,
}: GroupProps) {
  const deliveryOf = useDelivery();
  const { id: collectionId, name, itemIds } = collection;
  const agents = agentsFor?.(collectionId) ?? NO_AGENTS;
  const drafts = useMemo(() => draftsFor(collectionId), [draftsFor, collectionId]);
  const threads = useMemo(() => sortComments(collection.threads), [collection.threads]);
  return (
    <div role="group" aria-label={name} data-colab-comments-collection={collectionId}>
      <GroupHead>
        <h3 title={name}>{name}</h3>
        <span>{openCountLabel(openThreadCount([collection]))}</span>
        <OpenInCollection collection={collection} threadId={selectedId} onOpen={onOpenCollection} />
      </GroupHead>
      {itemIds.length === 0 && <Removed>The story is no longer in this collection.</Removed>}
      <ImagesIn collectionId={collectionId}>
        <Threads>
          {threads.map((thread) => {
            const ref = { collectionId, threadId: thread.id };
            const expanded = thread.id === selectedId;
            const place = marks?.places.get(threadKey(ref));
            const mark = marks?.show && place?.found ? place : null;
            const detached = !!place && !place.found && thread.anchor.type === 'element';
            const agent = agentRowParts(thread, agents, readOnly);
            const notFound = place && !place.found ? 'Not found on this page' : undefined;
            return (
              <ThreadRow
                key={thread.id}
                thread={thread}
                about={aboutThread(thread)}
                lead={
                  mark && (
                    <MarkNumber data-colab-mark-number="" style={markColors(mark.dark)}>
                      {mark.number}
                    </MarkNumber>
                  )
                }
                // As the mark's menu says it: "Open thread 3".
                leadLabel={mark ? `Thread ${mark.number}` : undefined}
                note={[notFound, agent.chip].filter(Boolean).join(' · ') || undefined}
                delivery={deliveryOf(collectionId, thread.id)}
                extra={
                  <>
                    {detached && onRepin && !readOnly && thread.status === 'open' && (
                      <RepinPrompt onRepin={() => onRepin(ref)} />
                    )}
                    {agent.status}
                  </>
                }
                actions={agent.actions}
                actionsShown={agent.actionsShown}
                link={collectionLink(ref, document.baseURI)}
                expanded={expanded}
                readOnly={readOnly}
                drafts={drafts}
                onToggle={() => select(expanded ? null : ref)}
                onStatus={async () => {
                  await setStatus(ref, thread.status === 'resolved' ? 'reopenThread' : 'resolveThread');
                  return true;
                }}
                onReply={(_, body, replyId, images) => reply(ref, body, replyId, images)}
                onEdit={(_, messageId, body) => editMessage(ref, messageId, body)}
                onDelete={(_, messageId) => deleteMessage(ref, messageId)}
              />
            );
          })}
        </Threads>
      </ImagesIn>
    </div>
  );
}

function OpenInCollection({
  collection: { id, name, itemIds },
  threadId,
  onOpen,
  children = 'Open in collection',
}: {
  collection: StoryInCollection;
  threadId?: string | null;
  onOpen: CommentsPanelProps['onOpenCollection'];
  children?: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="small"
      ariaLabel={`Open in ${name}`}
      tooltip={threadId ? `Open this thread in ${name}` : `Open ${name}`}
      data-colab-open-collection={id}
      onClick={() =>
        onOpen(
          threadId ? { collectionId: id, itemId: null, threadId } : { collectionId: id, itemId: itemIds[0] ?? null },
        )
      }
    >
      {children}
    </Button>
  );
}

function NoThreads({
  collections,
  readOnly,
  composed,
  onOpen,
}: {
  collections: readonly StoryInCollection[];
  readOnly: boolean;
  composed: boolean;
  onOpen: CommentsPanelProps['onOpenCollection'];
}) {
  if (composed)
    return (
      <Empty data-colab-comments-empty="composed">
        <strong>No comments on this story</strong>
        This story is from a composed Storybook. Commenting is not available on it here.
      </Empty>
    );
  if (!collections.length)
    return (
      <Empty data-colab-comments-empty="no-collection">
        <strong>No comments on this story</strong>
        {readOnly
          ? 'It is in none of the published collections.'
          : 'It is not in a collection yet. A comment here will be saved to the Inbox collection.'}
      </Empty>
    );
  return (
    <Empty data-colab-comments-empty="no-threads">
      <strong>No comments on this story</strong>
      {collections.length === 1 ? 'It is in this collection:' : 'It is in these collections:'}
      <div>
        {collections.map((collection) => (
          <OpenInCollection key={collection.id} collection={collection} onOpen={onOpen}>
            {collection.name}
          </OpenInCollection>
        ))}
      </div>
    </Empty>
  );
}

export function CommentsPanel({ state, reload, setStatus, commenting, ...props }: CommentsPanelProps) {
  const { storyId, status, error, collections, selected } = state;
  const { readOnly = false, composed = false, select, onOpenCollection, marks } = props;
  const saved = commenting?.saved;
  const hasMarks = !!marks && marks.places.size > 0;
  useMinuteTick();
  const listRef = useRef<HTMLDivElement>(null);
  const withThreads = collections.filter(({ threads }) => threads.length > 0);

  const [failure, setFailure] = useState<{ storyId?: string; message: string } | null>(null);
  const saveStatus: StoryThreads['setStatus'] = async (ref, op) => {
    setFailure(null);
    try {
      await setStatus(ref, op);
    } catch (reason) {
      setFailure({ storyId, message: reason instanceof Error ? reason.message : String(reason) });
    }
  };

  // What a comment links to: the story's own threads are known here, other things by their kind.
  const { onOpenStory, storyName } = props;
  const links: LinkActions | null = onOpenStory
    ? {
        describe: (link) => {
          const name = storyName?.(link.storyId);
          const thread =
            link.threadId &&
            collections.find(({ id }) => id === link.collectionId)?.threads.find(({ id }) => id === link.threadId);
          if (thread) return { label: commentLabel(messageWords(thread)) };
          const kind = linkKind(link);
          if (kind === 'Story' || kind === 'Collection') return { label: name ?? kind };
          return { label: name ? `${kind} in ${name}` : kind };
        },
        open: ({ storyId: to, collectionId, threadId, itemId, sectionId }) => {
          const ref = collectionId && threadId ? { collectionId, threadId } : null;
          const here = collections.find(({ id }) => id === collectionId)?.threads.some(({ id }) => id === threadId);
          if (ref && here) select(ref);
          else if (collectionId) onOpenCollection({ collectionId, itemId: itemId ?? null, threadId, sectionId });
          else onOpenStory(to);
        },
      }
    : null;

  // Resolving moves a row below the open ones, and moving an element in the document drops its focus.
  const focused = typeof document === 'undefined' ? null : document.activeElement;
  useLayoutEffect(() => {
    if (
      focused instanceof HTMLElement &&
      document.activeElement === document.body &&
      listRef.current?.contains(focused)
    )
      focused.focus({ preventScroll: true });
  });

  // The box a comment was written in is gone once it is saved. Go on from its row in the list.
  const savedId = saved?.threadId;
  useEffect(() => {
    if (!savedId) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      listRef.current
        ?.querySelector<HTMLElement>(`[data-colab-thread-row="${savedId}"]`)
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [savedId]);

  // Whoever selected the thread (a press here, or something else on the page), show it.
  const selectedKey = selected && threadKey(selected);
  const shown = !!selected && withThreads.some(({ id }) => id === selected.collectionId);
  useLayoutEffect(() => {
    const card = listRef.current?.querySelector('[data-colab-thread]');
    if (shown && card) revealInList(card, listRef.current!);
  }, [selectedKey, shown]);

  return (
    <LinkProvider value={links}>
      <Root data-colab-comments-panel={status}>
        {readOnly && <Note>Read-only: comments can be added and answered where this Storybook is developed.</Note>}
        {failure && failure.storyId === storyId && (
          <Note role="alert">
            {failure.message}
            <Button variant="ghost" size="small" ariaLabel={false} onClick={() => setFailure(null)}>
              Dismiss
            </Button>
          </Note>
        )}
        {status === 'error' && (
          <Note role="alert">
            Couldn’t load the comments: {error}
            <Button variant="outline" size="small" ariaLabel={false} onClick={reload}>
              Try again
            </Button>
          </Note>
        )}
        {(commenting || hasMarks) && (
          <Header>
            {commenting && (
              <ToggleButton
                variant="ghost"
                size="small"
                ariaLabel={false}
                pressed={commenting.picking}
                data-colab-new-comment=""
                onClick={commenting.toggle}
              >
                <CommentAddIcon aria-hidden />
                New comment
              </ToggleButton>
            )}
            {marks && hasMarks && (
              <label>
                <Form.Checkbox
                  role="switch"
                  checked={marks.show}
                  data-colab-show-marks=""
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) => marks.setShow(event.target.checked)}
                />
                Show marks
              </label>
            )}
          </Header>
        )}
        {!readOnly && !composed && <AgentBar />}
        {commenting?.picking && commenting.repinning && (
          <Note role="status" data-colab-repin-hint="">
            Click the element this comment is about to re-pin it. Esc stops.
          </Note>
        )}
        {commenting?.repinError && (
          <Note role="alert">
            {commenting.repinError}
            <Button variant="ghost" size="small" ariaLabel={false} onClick={commenting.dismissRepinError}>
              Dismiss
            </Button>
          </Note>
        )}
        {commenting?.picking && !commenting.repinning && !commenting.draft && !commenting.writing && (
          <Note role="status" data-colab-picking-hint="">
            Click an element in the story to comment on it, or empty space for the whole story. Esc stops.
          </Note>
        )}
        {commenting?.draft && !commenting.picking && (
          <Note role="status" data-colab-kept-draft="">
            <span>Unsent comment on {commenting.draft.label}</span>
            <NoteActions>
              <Button variant="outline" size="small" ariaLabel={false} onClick={commenting.resumeDraft}>
                Continue
              </Button>
              <Button variant="ghost" size="small" ariaLabel={false} onClick={commenting.discardDraft}>
                Discard
              </Button>
            </NoteActions>
          </Note>
        )}
        {saved && (
          <Note role="status" data-colab-comment-saved={saved.threadId}>
            <span>Saved to {saved.collectionName}</span>
            <NoteActions>
              <Button
                variant="outline"
                size="small"
                ariaLabel={false}
                onClick={() =>
                  onOpenCollection({ collectionId: saved.collectionId, itemId: null, threadId: saved.threadId })
                }
              >
                Open {saved.collectionName}
              </Button>
              <Button variant="ghost" size="small" ariaLabel={false} onClick={commenting?.dismissSaved}>
                Dismiss
              </Button>
            </NoteActions>
          </Note>
        )}
        <List
          ref={listRef}
          data-colab-thread-list=""
          role="region"
          aria-label="Comments on this story"
          aria-busy={status === 'loading'}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !selected) return;
            // While picking (Re-pin starts it from here), Escape ends picking first.
            if (commenting?.picking) return;
            event.preventDefault();
            event.stopPropagation();
            listRef.current
              ?.querySelector<HTMLElement>('[data-colab-thread-row][aria-expanded="true"]')
              ?.focus({ preventScroll: true });
            select(null);
          }}
        >
          {status === 'ready' && withThreads.length === 0 && (
            <NoThreads collections={collections} readOnly={readOnly} composed={composed} onOpen={onOpenCollection} />
          )}
          {withThreads.map((collection) => (
            <CollectionThreads
              key={collection.id}
              {...props}
              onRepin={commenting?.repin}
              setStatus={saveStatus}
              collection={collection}
              selectedId={selected?.collectionId === collection.id ? selected.threadId : null}
            />
          ))}
        </List>
      </Root>
    </LinkProvider>
  );
}

/** The tab: "Comments", with the number of open threads. */
export function CommentsTitle({ collections }: Pick<StoryThreadsState, 'collections'>) {
  const count = openThreadCount(collections);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span>Comments</span>
      {count > 0 && (
        <span data-colab-comments-count={count} title={openCountLabel(count)}>
          <Badge compact>{count}</Badge>
        </span>
      )}
    </div>
  );
}
