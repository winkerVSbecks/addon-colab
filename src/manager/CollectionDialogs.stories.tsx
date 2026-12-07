import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';

import { withUiTheme } from '../stories-support';
import { AddStoriesDialog, CollectionDeleteDialog, CollectionNameDialog } from './CollectionDialogs';

const meta = {
  title: 'Addon/Collection dialogs',
  decorators: [withUiTheme],
  // A fixed theme, so snapshots do not follow the capture browser's colour scheme.
  parameters: { layout: 'fullscreen', uiTheme: 'light' },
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

/** From a story's Add to collection menu: the collection is created with the story in it. */
export const NewCollectionWithStory: NameStory = {
  render: (args) => <CollectionNameDialog {...args} />,
  args: { ...nameArgs, mode: 'create', initialName: 'Button', storyName: 'Example/Button › Primary' },
};

export const RenameCollection: NameStory = {
  render: (args) => <CollectionNameDialog {...args} />,
  args: { ...nameArgs, mode: 'rename', initialName: 'Checkout review' },
};

export const DeleteConfirmation: DeleteStory = {
  render: (args) => <CollectionDeleteDialog {...args} />,
  args: deleteArgs,
};

export const DeleteConfirmationDark: DeleteStory = {
  ...DeleteConfirmation,
  parameters: { uiTheme: 'dark', backgrounds: { value: 'dark' } },
};

export const NewCollectionDark: NameStory = {
  ...NewCollection,
  parameters: { uiTheme: 'dark', backgrounds: { value: 'dark' } },
};

/** A broken collection: no counts. */
export const DeleteBrokenCollection: DeleteStory = {
  render: (args) => <CollectionDeleteDialog {...args} />,
  args: { ...deleteArgs, name: 'broken.json', fileId: 'broken', counts: undefined },
};

const storyIndex = Object.fromEntries(
  [
    ['Example/Button', ['Primary', 'Secondary', 'Large', 'Small']],
    ['Example/Header', ['Logged In', 'Logged Out']],
    ['Example/Page', ['Logged Out', 'Logged In']],
    ['Checkout/Payment form', ['Empty', 'Filled', 'Card declined', 'Saving']],
  ].flatMap(([title, names]) =>
    (names as string[]).map((name) => {
      const id = `${(title as string).toLowerCase().replace(/[^a-z]+/g, '-')}--${name.toLowerCase().replace(/ /g, '-')}`;
      return [id, { type: 'story', id, title: title as string, name }];
    }),
  ),
);

export const AddStories: StoryObj<typeof AddStoriesDialog> = {
  render: (args) => <AddStoriesDialog {...args} />,
  args: {
    open: true,
    onOpenChange: fn(),
    onSubmit: fn(async () => {}),
    collectionName: 'Checkout review',
    index: storyIndex,
  },
};
