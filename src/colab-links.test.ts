import { describe, expect, it } from 'vitest';

import { collectionLink, linkParts, linkUrl, parseColabLink } from './colab-links';

const PREVIEW = 'http://localhost:6006/iframe.html?viewMode=story&id=x--y';
const PUBLISHED = 'https://main--abc.example.com/storybook/iframe.html';
const BOARD = 'colab-collection-board--collection';
const at = (query: string, origin = 'http://localhost:6006/') => `${origin}?path=/story/${BOARD}${query}`;

describe('collectionLink', () => {
  it('is the manager URL that opens the place', () => {
    const link = (place: object) => collectionLink({ collectionId: 'board', ...place }, PREVIEW);
    expect(link({})).toBe(at(''));
    expect(link({ threadId: 'thread-1' })).toBe(at('&thread=thread-1'));
    expect(link({ itemId: 'item-1' })).toBe(at('&frame=item-1'));
    expect(link({ sectionId: 'section-1' })).toBe(at('&section=section-1'));
    expect(collectionLink({ collectionId: 'board' }, PUBLISHED)).toBe(
      at('', 'https://main--abc.example.com/storybook/'),
    );
  });

  it('keeps an id with other characters whole', () => {
    const url = collectionLink({ collectionId: 'board', itemId: 'a&b=c #1' }, PREVIEW);
    expect(parseColabLink(url, PREVIEW)).toEqual({ storyId: BOARD, collectionId: 'board', itemId: 'a&b=c #1' });
  });
});

describe('parseColabLink', () => {
  it('reads what a link in this Storybook opens', () => {
    expect(parseColabLink(at('&thread=t1&frame=i1'), PREVIEW)).toEqual({
      storyId: BOARD,
      collectionId: 'board',
      threadId: 't1',
    });
    expect(parseColabLink(at('&section=s1'), PREVIEW)).toMatchObject({ collectionId: 'board', sectionId: 's1' });
    expect(parseColabLink('http://localhost:6006/?path=/story/button--primary&args=a:b', PREVIEW)).toEqual({
      storyId: 'button--primary',
    });
    expect(parseColabLink('http://localhost:6006/?path=/docs/button--docs', PREVIEW)).toEqual({
      storyId: 'button--docs',
    });
  });

  it('reads a teammate’s local link, also in a published Storybook, and points it here', () => {
    const link = parseColabLink(at('&thread=t1', 'http://127.0.0.1:9009/'), PUBLISHED);
    expect(link).toMatchObject({ collectionId: 'board', threadId: 't1' });
    expect(linkUrl(link!, PUBLISHED)).toBe(at('&thread=t1', 'https://main--abc.example.com/storybook/'));
  });

  it('leaves other URLs alone', () => {
    for (const url of [
      at('', 'https://other.example.com/'),
      at('', 'https://main--abc.example.com/another/'),
      'http://localhost:6006/',
      'http://localhost:6006/?path=/settings/about',
      'http://localhost:6006/?path=/story/a b',
      'javascript:alert(1)',
      'not a url',
    ])
      expect(parseColabLink(url, PUBLISHED), url).toBeNull();
  });
});

describe('linkParts', () => {
  it('cuts text at its links and leaves the sentence its punctuation', () => {
    const url = at('&thread=t1');
    expect(linkParts(`See ${url}. Then (https://example.com/a_(b)), ok?`, PREVIEW)).toEqual([
      'See ',
      { url, link: { storyId: BOARD, collectionId: 'board', threadId: 't1' } },
      '. Then (',
      { url: 'https://example.com/a_(b)', link: null },
      '), ok?',
    ]);
  });

  it('has nothing to cut in text without a link', () => {
    expect(linkParts('Compare http:// and javascript:alert(1)', PREVIEW)).toEqual([
      'Compare http:// and javascript:alert(1)',
    ]);
  });
});
