import type { API } from 'storybook/manager-api';
import { isCollectionEntry, isCollectionStoryId } from './collection-entry';
import { ADDON_ID } from './constants';

export const REQUEST_REF = ADDON_ID + '/request-ref';
export const RESOLVED_REF = ADDON_ID + '/resolved-ref';
export const REFS_CHANGED = ADDON_ID + '/refs-changed';

export interface RefStory {
  refId: string;
  storyId: string;
}

export interface ResolvedRef extends RefStory {
  pending?: boolean;
  refTitle?: string;
  story?: { title: string; name: string; previewHref: string; managerHref: string };
}

/** Resolve against the host's current composition. Never trust a URL from a file or drag. */
export function resolveRef(
  api: Pick<API, 'getRefs' | 'getData' | 'getStoryHrefs'>,
  { storyId, refId }: RefStory,
): ResolvedRef {
  const target = { storyId, refId };
  const refs = api.getRefs();
  if (!refId || !Object.hasOwn(refs, refId) || isCollectionStoryId(storyId)) return target;
  const ref = refs[refId];
  if (!ref || ref.indexError) return target;
  if (!ref.index) return isDiscovering(ref) ? { ...target, pending: true } : target;
  const entry = api.getData(storyId, refId);
  if (entry?.type !== 'story' || isCollectionEntry(entry)) return target;
  const hrefs = api.getStoryHrefs(storyId, {
    refId,
    base: 'origin',
    inheritArgs: false,
    inheritGlobals: false,
    embed: true,
  });
  return { ...target, refTitle: ref.title, story: { title: entry.title, name: entry.name, ...hrefs } };
}

function isDiscovering(ref: ReturnType<API['getRefs']>[string]) {
  return !ref.index && !ref.indexError && (ref.type === 'server-checked' || ref.type === 'unknown');
}

// Storybook can restore a pre-discovery snapshot while rebuilding sidebar
// filters. Recheck after ref changes, with a budget per project and URL.
export function recoverPendingRefs(api: Pick<API, 'getRefs' | 'checkRef'>, attempts: Map<string, number>) {
  const pending = Object.values(api.getRefs()).filter(isDiscovering);
  const timers = pending.map(({ id, url }) =>
    setTimeout(() => {
      const ref = api.getRefs()[id];
      const key = JSON.stringify([id, url]);
      const count = attempts.get(key) ?? 0;
      if (!ref || ref.url !== url || !isDiscovering(ref) || count >= 2) return;
      attempts.set(key, count + 1);
      void api.checkRef(ref).catch(() => {
        // The frame has its own timeout. Never block another project's recovery.
      });
    }, 1500),
  );
  return () => timers.forEach(clearTimeout);
}
