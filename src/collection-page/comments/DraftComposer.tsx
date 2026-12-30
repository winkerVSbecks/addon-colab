/** The box a new thread is written in, next to its pin: what it is about, then the text. */
import React from 'react';

import { AgentNote } from './AgentBar';
import { type CloseReason, NonModalPopover } from './NonModalPopover';
import type { DraftImage } from './message-images';
import { Composer, ComposerCard, Muted } from './thread-ui';
import type { Draft } from './use-threads';

export interface DraftComposerProps {
  /** The draft's pin. */
  anchor: HTMLElement;
  /** See `NonModalPopover`. */
  clip?: Element | null;
  draft: Pick<Draft, 'label' | 'text' | 'images' | 'agent'>;
  /** Shown above the text: where the thread is saved, for one. */
  note?: React.ReactNode;
  /** It cannot be sent now; the text can still be written. */
  blocked?: boolean;
  /** The text cannot be changed now. */
  readOnly?: boolean;
  onClose: (reason: CloseReason, target?: Element) => void;
  onTextChange: (text: string) => void;
  onImagesChange?: (images: DraftImage[]) => void;
  onSubmit: (body: string, images: readonly DraftImage[]) => Promise<boolean>;
  onCancel: () => void;
}

export function DraftComposer({
  anchor,
  clip,
  draft,
  note,
  blocked,
  readOnly,
  onClose,
  onTextChange,
  onImagesChange,
  onSubmit,
  onCancel,
}: DraftComposerProps) {
  return (
    <NonModalPopover anchor={anchor} ariaLabel="New thread" clip={clip} onClose={onClose}>
      <ComposerCard data-colab-draft="" data-colab-agent-draft={draft.agent ? '' : undefined}>
        <Muted title={draft.label}>{draft.label}</Muted>
        {note}
        <Composer
          name="thread"
          placeholder="Add a comment…"
          submitLabel="Comment"
          initial={draft.text}
          initialImages={draft.images}
          autoFocus={!draft.agent}
          blocked={blocked}
          readOnly={readOnly}
          onTextChange={onTextChange}
          onImagesChange={onImagesChange}
          onSubmit={onSubmit}
          onCancel={onCancel}
        />
        {!draft.agent && <AgentNote />}
      </ComposerCard>
    </NonModalPopover>
  );
}
