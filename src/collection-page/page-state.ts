/**
 * How the collection page decides what to show before and after asking the collection server. Pure, so it
 * can be tested without a browser; `useCollectionRouteState` in `CollectionRoute.tsx` wires it to the channel.
 */
import { isCollectionId } from '../collection-file';
import { CollectionRequestError } from '../channel';
import type { CollectionRouteState } from './CollectionRouteView';

/**
 * The problem shown for a file whose name is not a collection id (`My Board!.json`). The store only
 * opens files named like a collection id and answers NOT_FOUND for anything else, so the page must not
 * ask: the file exists, and the fix is to rename it.
 */
function badFileNameErrors(fileId: string): string[] {
  return [`file name: "${fileId}" is not a collection id (a lowercase slug such as "design-review")`];
}

/**
 * The state to show before the server answers, or `null` when the page has to ask. A bad file name
 * goes straight to the invalid state.
 */
export function initialCollectionRouteState(fileId: string): CollectionRouteState | null {
  if (!isCollectionId(fileId)) return { kind: 'invalid', fileId, errors: badFileNameErrors(fileId) };
  return null;
}

/** The state for a failed `get` of this collection. */
export function collectionRouteStateFromError(fileId: string, error: unknown): CollectionRouteState {
  if (!isCollectionId(fileId)) return { kind: 'invalid', fileId, errors: badFileNameErrors(fileId) };
  if (error instanceof CollectionRequestError) {
    if (error.code === 'NOT_FOUND') return { kind: 'missing', fileId };
    if (error.code === 'INVALID_FILE' || error.code === 'INVALID_INPUT') {
      return { kind: 'invalid', fileId, errors: error.errors.length ? error.errors : [error.message] };
    }
    return { kind: 'error', message: error.message };
  }
  return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
}
