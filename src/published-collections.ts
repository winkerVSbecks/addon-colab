/**
 * Preview side of the Comments panel in a static build, where there is no collection server: answers the
 * manager's `findStory` requests from the collections published with the Storybook (each collection entry
 * carries its own, see `collectionCsfStub`). Nothing else is answered: a published collection is read-only.
 */
import {
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type ChannelLike,
  type CollectionRequest,
  type CollectionRequestBody,
  type CollectionResponse,
  type CollectionResponseBody,
  decodeCollectionMessage,
  encodeCollectionMessage,
} from './channel';
import { COLLECTION_PUBLISHED_PARAMETER, isCollectionEntry } from './collection-entry';
import { type CollectionFile, storyInCollection } from './collection-file';

/** Every collection in this build, by name. One that cannot be loaded is left out. */
export async function loadPublishedCollections(
  getIndex: () => Promise<{ entries: Record<string, { id: string; tags?: string[] }> }>,
  loadStory: (id: string) => Promise<{ parameters: Record<string, unknown> }>,
): Promise<CollectionFile[]> {
  const entries = Object.values((await getIndex()).entries).filter(isCollectionEntry);
  const stories = await Promise.allSettled(entries.map(({ id }) => loadStory(id)));
  return stories
    .flatMap((story) => {
      const collection = story.status === 'fulfilled' && story.value.parameters[COLLECTION_PUBLISHED_PARAMETER];
      return collection ? [collection as CollectionFile] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

async function fromThisPreview(): Promise<CollectionFile[]> {
  const { __STORYBOOK_PREVIEW__: preview } = globalThis as unknown as {
    __STORYBOOK_PREVIEW__: { loadStory: (options: { storyId: string }) => Promise<{ parameters: never }> };
  };
  return loadPublishedCollections(
    async () => {
      const response = await fetch('./index.json');
      if (!response.ok) throw new Error(`Couldn't load the story index (${response.status})`);
      return response.json();
    },
    (storyId) => preview.loadStory({ storyId }),
  );
}

/** Call once per preview, in a static build only. */
export function servePublishedCollections(channel: ChannelLike, load = fromThisPreview): void {
  let collections: Promise<CollectionFile[]> | undefined;
  channel.on(COLLECTION_REQUEST, async (request: CollectionRequest) => {
    const body = decodeCollectionMessage<CollectionRequestBody>(request?.payload);
    if (body?.op !== 'findStory') return;
    const { storyId } = body.args as { storyId: string };
    let answer: CollectionResponseBody<'findStory'>;
    try {
      const all = await (collections ??= load());
      answer = {
        success: true,
        result: { collections: all.flatMap((collection) => storyInCollection(collection, storyId) ?? []) },
      };
    } catch (error) {
      collections = undefined;
      answer = { success: false, code: 'INTERNAL', error: error instanceof Error ? error.message : String(error) };
    }
    const response: CollectionResponse = { id: request.id, payload: encodeCollectionMessage(answer) };
    channel.emit(COLLECTION_RESPONSE, response);
  });
}
