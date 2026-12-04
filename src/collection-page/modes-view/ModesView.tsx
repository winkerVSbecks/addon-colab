/**
 * "View modes" (`src/modes-view.ts`): a story's modes side by side on its own page. This is the ordinary
 * collection page (`CollectionPage`), modes on, on an unsaved collection holding the one story, kept in
 * memory by a draft channel (`./draft-channel`). The bar above it saves the view as a real collection,
 * which the manager then opens, or closes it and shows the story again.
 *
 * Everything the page lets you change (view, viewports, which modes show, even adding stories by dragging
 * them in) changes the draft only, and is what gets saved. Threads need a saved collection.
 */
import React, { useMemo, useState } from 'react';

import { styled } from 'storybook/theming/emotion';

import type { ChannelLike } from '../../channel';
import type { CollectionFile } from '../../collection-file';
import { OPEN_COLLECTION, draftModesCollection } from '../../modes-view';
import { type ThemeChoice, StorybookThemeProvider, chooseCollectionTheme } from '../../ui-theme';
import { CollectionPage } from '../collection/CollectionPage';
import type { ViewportConfig } from '../collection/viewport-config';
import { storyTitle } from '../frame/story-title';
import { useManagerTheme } from '../manager-theme';
import { ModesViewBar } from './ModesViewBar';
import { createDraftChannel, saveDraft } from './draft-channel';

interface ModesViewProps {
  /** The story whose modes are shown. */
  story: { id: string; title: string; name: string };
  channel: ChannelLike;
  /** Goes back to the story (clears the modes global). */
  onClose: () => void;
  /** False in a static build, which has no collection server to save to. */
  canSave: boolean;
  /** Overrides the manager's theme (`parameters.colab.theme`). */
  theme?: ThemeChoice;
  /** Used until the manager says which theme it uses (`parameters.docs.theme`). */
  fallback?: ThemeChoice;
  viewports?: ViewportConfig;
}

const Page = styled.div(({ theme }) => ({
  position: 'fixed',
  inset: 0,
  zIndex: 1,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  background: theme.background.content,
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
}));

/** Holds the collection page, which fills its nearest positioned box. */
const Body = styled.div({ position: 'relative', flex: '1 1 auto', minHeight: 0 });

export function ModesView({ story, channel, onClose, canSave, theme, fallback, viewports }: ModesViewProps) {
  const { id, title, name } = story;
  const initial = useMemo(() => draftModesCollection(id, { title, name }), [id, title, name]);
  const [draft, setDraft] = useState<CollectionFile>(initial);
  const draftChannel = useMemo(() => createDraftChannel(channel, initial, setDraft), [channel, initial]);
  const manager = useManagerTheme(channel);

  const save = async (collectionName: string) => {
    const saved = await saveDraft(channel, draftChannel.current(), collectionName);
    channel.emit(OPEN_COLLECTION, { id: saved.id });
  };

  return (
    <StorybookThemeProvider theme={chooseCollectionTheme({ theme, manager, fallback })}>
      <Page data-colab-modes-view={story.id}>
        <ModesViewBar
          storyLabel={storyTitle(story).short}
          defaultName={initial.name}
          canSave={canSave}
          onSave={save}
          onClose={onClose}
        />
        <Body>
          <CollectionPage collection={draft} channel={draftChannel} viewports={viewports} />
        </Body>
      </Page>
    </StorybookThemeProvider>
  );
}
