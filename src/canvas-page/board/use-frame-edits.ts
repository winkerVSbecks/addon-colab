/**
 * Frame changes made on the board: shown at once, written to the store once per gesture, and kept
 * on top of the canvas file until the file has caught up (see `src/board/frame-edits.ts`), so our
 * own change event never snaps a frame back and remote changes still show.
 *
 * Only user changes are written. A frame's rendered height is never saved here: a stored `height`
 * is the minimum the user resized the frame to (see `use-rendered-heights.ts` for the agent's view).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  type FrameEditChanges,
  type FrameEdits,
  applyFrameEdits,
  dropEdit,
  markSaved,
  markSaving,
  settleFrameEdits,
  withLiveEdit,
} from '../../board/frame-edits';
import { withMinimumSize } from '../../board/frame-defaults';
import { type Frame, boardFrames, framePlacement } from '../../board/frames';
import type { CanvasFile } from '../../canvas-file';
import { CanvasRequestError, type ChannelLike, requestCanvas } from '../../channel';

/** `height: null` removes the height so the frame sizes to its content. */
type FrameChanges = Partial<Pick<Frame, 'x' | 'y' | 'width'>> & { height?: number | null };

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface FrameEditsApi {
  /** The frames to show: the file plus local edits, at no less than the minimum frame size. */
  frames: Frame[];
  /** Shows a change at once without saving (during a drag). */
  preview: (frameId: string, changes: FrameEditChanges) => void;
  /** Saves the frame's pending change (end of a drag). */
  commit: (frameId: string) => void;
  /** Hides the frame at once and removes it from the file. Resolves to whether the file was changed. */
  remove: (frameId: string) => Promise<boolean>;
  /**
   * Puts a removed frame back with the same id, at `index` in the stacking order (undo of `remove`).
   * Resolves to whether the frame is on the canvas afterwards.
   */
  restore: (frame: Frame, index: number) => Promise<boolean>;
}

export function useFrameEdits(
  canvas: CanvasFile,
  channel: ChannelLike,
  onError: (message: string) => void,
): FrameEditsApi {
  const editsRef = useRef<FrameEdits>(new Map());
  const [version, setVersion] = useState(0);
  const canvasRef = useRef(canvas);
  canvasRef.current = canvas;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const update = useCallback((next: FrameEdits) => {
    if (next === editsRef.current) return;
    editsRef.current = next;
    setVersion((v) => v + 1);
  }, []);

  const fileFrames = useMemo(() => boardFrames(canvas), [canvas]);

  // Every new file state: forget edits the file has caught up with.
  useEffect(() => {
    update(settleFrameEdits(editsRef.current, fileFrames, canvas.updatedAt));
  }, [canvas, fileFrames, update]);

  const write = useCallback(
    async (frameId: string, run: () => Promise<{ canvas: CanvasFile }>): Promise<boolean> => {
      const saving = markSaving(editsRef.current, frameId);
      update(saving.edits);
      try {
        const result = await run();
        update(markSaved(editsRef.current, frameId, saving.revision ?? -1, result.canvas.updatedAt));
        const latest = canvasRef.current;
        update(settleFrameEdits(editsRef.current, boardFrames(latest), latest.updatedAt));
        return true;
      } catch (error) {
        update(dropEdit(editsRef.current, frameId, saving.revision));
        // The frame was removed elsewhere meanwhile: nothing to save, and nothing to tell.
        if (error instanceof CanvasRequestError && error.code === 'NOT_FOUND') return false;
        onErrorRef.current(`Couldn't save the change: ${describe(error)}`);
        return false;
      }
    },
    [update],
  );

  const preview = useCallback(
    (frameId: string, changes: FrameEditChanges) => update(withLiveEdit(editsRef.current, frameId, changes)),
    [update],
  );

  const commit = useCallback(
    (frameId: string) => {
      const edit = editsRef.current.get(frameId);
      if (!edit || edit.state !== 'live') return;
      const changes: FrameChanges = { ...edit.changes };
      delete (changes as FrameEditChanges).removed;
      const file = boardFrames(canvasRef.current).find((frame) => frame.id === frameId);
      // Nothing actually changed (a click on the title): drop the edit without a write.
      const unchanged =
        !!file &&
        (Object.keys(changes) as (keyof FrameChanges)[]).every((key) =>
          key === 'height' ? (changes.height ?? undefined) === file.height : changes[key] === file[key],
        );
      if (unchanged) {
        update(dropEdit(editsRef.current, frameId, edit.revision));
        return;
      }
      if (!file) return;
      const { height, ...rest } = changes;
      const placement = framePlacement({
        ...file,
        ...rest,
        height: height === null ? undefined : (height ?? file.height),
      });
      void write(frameId, () =>
        requestCanvas(channel, 'setItemPlacement', { canvasId: canvasRef.current.id, itemId: frameId, placement }),
      );
    },
    [channel, update, write],
  );

  const remove = useCallback(
    (frameId: string) => {
      update(withLiveEdit(editsRef.current, frameId, { removed: true }));
      return write(frameId, () =>
        requestCanvas(channel, 'removeItem', { canvasId: canvasRef.current.id, itemId: frameId }),
      );
    },
    [channel, update, write],
  );

  const restore = useCallback(
    async (frame: Frame, index: number) => {
      try {
        const item = { id: frame.id, storyId: frame.storyId, placement: framePlacement(frame) };
        await requestCanvas(channel, 'restoreItem', { canvasId: canvasRef.current.id, item, index });
        return true;
      } catch (error) {
        // Already back (undone twice, or restored elsewhere): nothing to do.
        if (error instanceof CanvasRequestError && error.code === 'ALREADY_EXISTS') return true;
        onErrorRef.current(`Couldn't put the story back: ${describe(error)}`);
        return false;
      }
    },
    [channel],
  );

  // `version` changes whenever the edits (kept in a ref) change.
  const frames = useMemo(
    () => applyFrameEdits(fileFrames, editsRef.current).map(withMinimumSize),
    [fileFrames, version],
  );

  return { frames, preview, commit, remove, restore };
}
