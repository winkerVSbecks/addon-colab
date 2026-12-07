import { describe, expect, it } from 'vitest';

import { collectionDetails, deleteContents, duplicateNames, suggestedCollectionName } from './wording';

describe('delete dialog wording', () => {
  it('names only what the collection holds', () => {
    expect(deleteContents({ frames: 0, comments: 0 })).toBe('');
    expect(deleteContents({ frames: 1, comments: 0 })).toBe(' with its 1 story');
    expect(deleteContents({ frames: 0, comments: 2 })).toBe(' with its 2 comments');
    expect(deleteContents({ frames: 3, comments: 1 })).toBe(' with its 3 stories and 1 comment');
    expect(deleteContents(undefined)).toBe('');
  });
});

describe('collection menu wording', () => {
  it('finds names used by more than one collection', () => {
    expect([...duplicateNames([{ name: 'Board' }, { name: 'board ' }, { name: 'Other' }])]).toEqual(['board']);
  });

  it('shows the file name only for collections that share a name', () => {
    const collection = { id: 'board-2', itemCount: 1, openThreadCount: 2 };
    expect(collectionDetails(collection)).toBe('1 story · 2 open');
    expect(collectionDetails(collection, { showFile: true })).toBe('board-2.json · 1 story · 2 open');
  });
});

describe('new collection from a story', () => {
  it("suggests the story's component as the name", () => {
    expect(suggestedCollectionName('Example/Button')).toBe('Button');
    expect(suggestedCollectionName('Forms / Checkout / Address form ')).toBe('Address form');
    expect(suggestedCollectionName('Page')).toBe('Page');
    expect(suggestedCollectionName(undefined)).toBe('');
  });
});
