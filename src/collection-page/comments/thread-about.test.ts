// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import type { Thread } from '../../collection-file';
import { threadAbout } from './ThreadSidebar';

const thread = (itemId: string): Thread => ({
  id: 'thread-1',
  author: 'user',
  body: 'Hello',
  status: 'open',
  anchor: { type: 'story', itemId, storyId: 'example-button--primary' },
  createdAt: '2026-12-29T12:00:00.000Z',
  replies: [],
});

describe('threadAbout', () => {
  const items = [
    { id: 'renamed', storyId: 'example-button--primary', name: 'Main action' },
    { id: 'plain', storyId: 'example-button--primary' },
  ];

  it("uses the story's canvas name for that placement only", () => {
    expect(threadAbout(thread('renamed'), items)).toBe('Main action');
    expect(threadAbout(thread('plain'), items)).not.toContain('Main action');
  });

  it('says when the story is gone', () => {
    expect(threadAbout(thread('gone'), items)).toMatch(/ \(no longer in the collection\)$/);
  });
});
