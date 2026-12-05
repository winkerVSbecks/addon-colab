import { describe, expect, it } from 'vitest';

import { searchStories } from './story-search';

const index = {
  'button--primary': { type: 'story', id: 'button--primary', title: 'Example/Button', name: 'Primary', tags: [] },
  'button--secondary': { type: 'story', id: 'button--secondary', title: 'Example/Button', name: 'Secondary' },
  'button--docs': { type: 'docs', id: 'button--docs', title: 'Example/Button', name: 'Docs' },
  'example-button': { type: 'component', id: 'example-button', name: 'Button' },
  'header--logged-in': { type: 'story', id: 'header--logged-in', title: 'Example/Header', name: 'Logged In' },
  'collections--board': {
    type: 'story',
    id: 'collections--board',
    title: 'Collections',
    name: 'Board',
    tags: ['colab-collection'],
  },
};

describe('story search for adding stories', () => {
  it('lists stories only, in index order, never docs, groups or collections', () => {
    expect(searchStories(index, '').map((story) => story.id)).toEqual([
      'button--primary',
      'button--secondary',
      'header--logged-in',
    ]);
  });

  it('matches every word of the query, in any order and case, against title and name', () => {
    expect(searchStories(index, 'button PRIM').map((story) => story.id)).toEqual(['button--primary']);
    expect(searchStories(index, 'in logged').map((story) => story.id)).toEqual(['header--logged-in']);
    expect(searchStories(index, 'example')).toHaveLength(3);
    expect(searchStories(index, 'nothing')).toEqual([]);
  });

  it('says where each story is and caps the results', () => {
    expect(searchStories(index, 'secondary')[0]).toEqual({
      id: 'button--secondary',
      name: 'Secondary',
      path: 'Example › Button',
    });
    expect(searchStories(index, '', { limit: 2 })).toHaveLength(2);
  });
});
