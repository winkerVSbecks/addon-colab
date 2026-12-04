import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';

import { lightAndDark } from '../../.storybook/modes';
import { withUiTheme } from '../stories-support';
import { CollectionDeleteDialog, CollectionNameDialog } from './CollectionDialogs';

const meta = {
  title: 'Addon/Collection dialogs',
  decorators: [withUiTheme],
  // The `theme` global's theme (light unless it says dark), so snapshots do not follow the capture
  // browser's colour scheme; Chromatic snapshots each dialog in both.
  parameters: { layout: 'fullscreen', chromatic: { modes: lightAndDark } },
} satisfies Meta;

export default meta;

type NameStory = StoryObj<typeof CollectionNameDialog>;
type DeleteStory = StoryObj<typeof CollectionDeleteDialog>;

const nameArgs = { open: true, onOpenChange: fn(), onSubmit: fn(async () => {}) };
const deleteArgs = {
  open: true,
  onOpenChange: fn(),
  onConfirm: fn(async () => {}),
  name: 'Checkout review',
  fileId: 'checkout-review',
  counts: { frames: 6, comments: 9 },
};

export const NewCollection: NameStory = {
  render: (args) => <CollectionNameDialog {...args} />,
  args: { ...nameArgs, mode: 'create' },
};

export const RenameCollection: NameStory = {
  render: (args) => <CollectionNameDialog {...args} />,
  args: { ...nameArgs, mode: 'rename', initialName: 'Checkout review' },
};

export const DeleteConfirmation: DeleteStory = {
  render: (args) => <CollectionDeleteDialog {...args} />,
  args: deleteArgs,
};

/** A broken collection: no counts. */
export const DeleteBrokenCollection: DeleteStory = {
  render: (args) => <CollectionDeleteDialog {...args} />,
  args: { ...deleteArgs, name: 'broken.json', fileId: 'broken', counts: undefined },
};
