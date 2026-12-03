import { useEffect, useState } from 'react';

import { type CollectionListing, type ChannelLike, onCollectionChanged, requestCollection } from '../channel';

export type CollectionListingState =
  | { status: 'loading' }
  | { status: 'ready'; listing: CollectionListing }
  | { status: 'error'; message: string };

/** The collection list from the server, refreshed whenever any collection changes. */
export function useCollectionListing(channel: ChannelLike): CollectionListingState {
  const [state, setState] = useState<CollectionListingState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      const request = ++latest;
      requestCollection(channel, 'list').then(
        (listing) => active && request === latest && setState({ status: 'ready', listing }),
        (error: Error) => active && request === latest && setState({ status: 'error', message: error.message }),
      );
    };
    load();
    // Many events arrive in bursts (an agent adding comments); reload once per burst.
    const unsubscribe = onCollectionChanged(channel, () => {
      clearTimeout(timer);
      timer = setTimeout(load, 100);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [channel]);

  return state;
}
