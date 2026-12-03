import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  CANVAS_SCHEMA_VERSION,
  type CanvasFile,
  CanvasEditError,
  addStoryItems,
  anchoredItem,
  canvasIdFromName,
  createCanvasFile,
  createId,
  fillThreadTarget,
  isBareTarget,
  isCanvasId,
  moveStoryItem,
  parseCanvasFile,
  removeStoryItem,
  reopenThread,
  reorderStoryItems,
  resolveThread,
  serializeCanvasFile,
  setCanvasDescription,
  setCanvasView,
  setStoryItemNote,
  sameViewport,
  setCanvasViewport,
  setStoryItemViewport,
  validateCanvasFile,
  MAX_MESSAGE_LENGTH,
} from './canvas-file';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const fixtureText = read('./__fixtures__/example-canvas.json');
const fixture = (): CanvasFile => JSON.parse(fixtureText);
/** Files written by older versions of the addon, which this version does not open. */
const OLDER_FILES = [
  ['version 1 (0.1.0)', 'v1-0.1.0.json', 1],
  ['version 2 (0.2.0 pre-release)', 'v2-0.2.0-pre.json', 2],
  ['version 2 with the free canvas view', 'v2-with-canvas-view.json', 2],
] as const;
const olderText = (file: string) => read(`./__fixtures__/older/${file}`);

/** The two example collections committed in `.storybook/collections/`. */
const COMMITTED_EXAMPLES = ['component-review', 'testing'].map((name) => ({
  name,
  text: read(`../.storybook/collections/${name}.json`),
}));

function without<T extends object>(value: T, key: keyof T): Partial<T> {
  const copy: Partial<T> = { ...value };
  delete copy[key];
  return copy;
}

function expectErrors(value: unknown): string[] {
  const result = validateCanvasFile(value);
  if (result.ok) throw new Error('expected the collection to be invalid');
  return result.errors;
}

function expectCanvas(value: unknown): CanvasFile {
  const result = validateCanvasFile(value);
  if (!result.ok) throw new Error(`expected a valid collection:\n${result.errors.join('\n')}`);
  return result.canvas;
}

describe('validateCanvasFile: valid files', () => {
  it('accepts the example file with items, notes, all anchor types and replies', () => {
    const result = parseCanvasFile(fixtureText);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const canvas = result.canvas;
    expect(canvas.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);
    expect(canvas.view).toBe('grid');
    expect(canvas.description).toMatch(/Header and button/);
    expect(canvas.items.map((item) => item.id)).toEqual(['item-header01', 'item-button01', 'item-page01']);
    expect(canvas.items[0]?.note).toBe('Check the Log in button weight.');
    const [elementThread, canvasThread, storyThread] = canvas.threads;
    expect(elementThread?.anchor).toMatchObject({ type: 'element', itemId: 'item-header01' });
    expect(canvasThread?.anchor).toEqual({ type: 'collection' });
    expect(storyThread?.anchor).toEqual({
      type: 'story',
      itemId: 'item-button01',
      storyId: 'example-button--primary',
      x: 24,
      y: 12,
    });
  });

  it('accepts an empty collection', () => {
    expect(validateCanvasFile(createCanvasFile({ id: 'empty', name: 'Empty' })).ok).toBe(true);
  });

  it('defaults the view to grid when it is absent', () => {
    expect(expectCanvas(without(fixture(), 'view')).view).toBe('grid');
  });

  it('accepts each view', () => {
    for (const view of ['grid', 'rows', 'columns'] as const) {
      expect(expectCanvas({ ...fixture(), view }).view).toBe(view);
    }
  });

  it('accepts optional fields being absent (description, note, role, name, offset)', () => {
    const canvas = fixture();
    delete canvas.description;
    delete canvas.items[0]!.note;
    const anchor = canvas.threads[0]!.anchor;
    if (anchor.type === 'element') {
      delete anchor.target.role;
      delete anchor.target.name;
    }
    canvas.threads[2]!.anchor = { type: 'story', itemId: 'item-button01', storyId: 'example-button--primary' };
    expect(validateCanvasFile(canvas).ok).toBe(true);
  });

  it('accepts anchors to items that were removed', () => {
    const canvas = fixture();
    canvas.items = [];
    expect(validateCanvasFile(canvas).ok).toBe(true);
  });

  it('accepts html and text at their 2000-character maximum, and a story anchor at offset 0,0', () => {
    const canvas = fixture();
    const anchor = canvas.threads[0]!.anchor;
    if (anchor.type !== 'element') throw new Error('fixture thread 0 should be an element thread');
    anchor.target.html = 'x'.repeat(2000);
    anchor.target.text = 'y'.repeat(2000);
    canvas.threads[2]!.anchor = { type: 'story', itemId: 'item-gone', storyId: 'example-button--primary', x: 0, y: 0 };
    expect(validateCanvasFile(canvas).ok).toBe(true);
  });

  it('accepts open threads without resolvedAt and resolved threads with it', () => {
    const canvas = fixture();
    expect(canvas.threads.map((c) => [c.status, c.resolvedAt !== undefined])).toEqual([
      ['open', false],
      ['resolved', true],
      ['open', false],
    ]);
    expect(validateCanvasFile(canvas).ok).toBe(true);
  });

  it('trims notes and descriptions', () => {
    const canvas = fixture();
    canvas.description = '  Spaced  ';
    canvas.items[0]!.note = '  Look here  ';
    const clean = expectCanvas(canvas);
    expect(clean.description).toBe('Spaced');
    expect(clean.items[0]!.note).toBe('Look here');
  });

  it('drops unknown keys', () => {
    const canvas = fixture();
    const result = validateCanvasFile({ ...canvas, extra: true, items: [{ ...canvas.items[0], extra: 1 }] });
    expect(result.ok && 'extra' in result.canvas).toBe(false);
    expect(result.ok && 'extra' in result.canvas.items[0]!).toBe(false);
  });
});

describe('validateCanvasFile: invalid files', () => {
  it('rejects non-objects and invalid JSON', () => {
    expect(expectErrors(null)[0]).toMatch(/^\(root\)/);
    expect(expectErrors([])[0]).toMatch(/^\(root\)/);
    const result = parseCanvasFile('{ not json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(/^invalid JSON/);
  });

  it('rejects a missing or unsupported schemaVersion with a clear message', () => {
    const withoutVersion: Partial<CanvasFile> = fixture();
    delete withoutVersion.schemaVersion;
    expect(expectErrors(withoutVersion)[0]).toMatch(/^schemaVersion:/);
    for (const version of [0, 4, '3', 2.5]) {
      expect(expectErrors({ ...fixture(), schemaVersion: version })).toEqual([
        `schemaVersion: unsupported version ${JSON.stringify(version)}; this addon reads version 3 only`,
      ]);
    }
  });

  it('rejects collection ids that are not lowercase slugs', () => {
    for (const id of ['Design Review', '../etc', 'a--b', '-a', '']) {
      expect(expectErrors({ ...fixture(), id })[0]).toMatch(/^id:/);
    }
  });

  it('rejects blank names, blank or long descriptions, unknown views and bad timestamps', () => {
    expect(expectErrors({ ...fixture(), name: '   ' })[0]).toMatch(/^name:/);
    expect(expectErrors({ ...fixture(), description: ' ' })[0]).toMatch(/^description:/);
    expect(expectErrors({ ...fixture(), description: 'x'.repeat(2001) })[0]).toMatch(/^description:/);
    expect(expectErrors({ ...fixture(), view: 'board' })[0]).toMatch(/^view:/);
    expect(expectErrors({ ...fixture(), view: 'collections' })[0]).toMatch(/^view:/);
    expect(expectErrors({ ...fixture(), updatedAt: 'yesterday' })[0]).toMatch(/^updatedAt:/);
  });

  it('rejects items without a story id, and blank or long notes', () => {
    const canvas = fixture();
    canvas.items[0]!.storyId = '';
    canvas.items[1]!.note = '  ';
    canvas.items[2]!.note = 'n'.repeat(501);
    expect(expectErrors(canvas)).toEqual([
      expect.stringMatching(/^items\[0\]\.storyId:/),
      expect.stringMatching(/^items\[1\]\.note:/),
      expect.stringMatching(/^items\[2\]\.note:/),
    ]);
  });

  it('rejects element target html or text longer than 2000 characters, and an empty role or name', () => {
    const canvas = fixture();
    const anchor = canvas.threads[0]!.anchor;
    if (anchor.type !== 'element') throw new Error('fixture thread 0 should be an element thread');
    anchor.target.html = 'x'.repeat(2001);
    anchor.target.text = 'y'.repeat(2001);
    anchor.target.role = '';
    anchor.target.name = '';
    expect(expectErrors(canvas)).toEqual([
      expect.stringMatching(/^threads\[0\]\.anchor\.target\.html:/),
      expect.stringMatching(/^threads\[0\]\.anchor\.target\.text:/),
      expect.stringMatching(/^threads\[0\]\.anchor\.target\.role:/),
      expect.stringMatching(/^threads\[0\]\.anchor\.target\.name:/),
    ]);
  });

  it('rejects a resolved thread without resolvedAt and an open thread with one', () => {
    const canvas = fixture();
    delete canvas.threads[1]!.resolvedAt;
    canvas.threads[2]!.resolvedAt = '2026-11-25T15:40:00.000Z';
    expect(expectErrors(canvas)).toEqual([
      'threads[1].resolvedAt: a resolved thread needs resolvedAt',
      'threads[2].resolvedAt: an open thread must not have resolvedAt',
    ]);
  });

  it('rejects a story anchor without itemId or storyId, with half an offset, or with a negative offset', () => {
    const canvas = fixture();
    const base = { type: 'story' as const, itemId: 'item-button01', storyId: 'example-button--primary' };
    const anchors: unknown[] = [
      { type: 'story', storyId: 'example-button--primary' },
      { type: 'story', itemId: 'item-button01', storyId: '' },
      { ...base, x: 10 },
      { ...base, y: 10 },
      { ...base, x: -1, y: 0 },
    ];
    const threads = anchors.map((anchor, i) => ({ ...canvas.threads[2]!, id: `thread-f${i}`, anchor }));
    expect(expectErrors({ ...canvas, threads })).toEqual([
      expect.stringMatching(/^threads\[0\]\.anchor\.itemId:/),
      expect.stringMatching(/^threads\[1\]\.anchor\.storyId:/),
      'threads[2].anchor.y: x and y must be given together',
      'threads[3].anchor.x: x and y must be given together',
      expect.stringMatching(/^threads\[4\]\.anchor\.x:/),
    ]);
  });

  it('rejects unknown authors and statuses, and empty bodies', () => {
    const canvas = fixture();
    (canvas.threads[0] as unknown as { author: string }).author = 'bot';
    (canvas.threads[1] as unknown as { status: string }).status = 'done';
    canvas.threads[0]!.replies[0]!.body = ' ';
    expect(expectErrors(canvas)).toEqual([
      expect.stringMatching(/^threads\[0\]\.author:/),
      expect.stringMatching(/^threads\[0\]\.replies\[0\]\.body:/),
      expect.stringMatching(/^threads\[1\]\.status:/),
    ]);
  });

  it('accepts a message of exactly MAX_MESSAGE_LENGTH characters and rejects a longer one, saying by how much', () => {
    const canvas = fixture();
    canvas.threads[0]!.body = `  ${'a'.repeat(MAX_MESSAGE_LENGTH)}\n`;
    expect(validateCanvasFile(canvas).ok).toBe(true);
    canvas.threads[0]!.body = 'a'.repeat(MAX_MESSAGE_LENGTH + 1);
    canvas.threads[0]!.replies[0]!.body = 'line\n'.repeat(2500);
    expect(expectErrors(canvas)).toEqual([
      'threads[0].body: must be at most 10,000 characters; this one has 10,001. Split it into a shorter message and replies',
      'threads[0].replies[0].body: must be at most 10,000 characters; this one has 12,499. Split it into a shorter message and replies',
    ]);
  });

  it('rejects an element anchor missing its target fields, and unknown anchor types (including v1 "frame")', () => {
    const canvas = fixture();
    const anchor = canvas.threads[0]!.anchor as unknown as { target: Partial<Record<string, string>> };
    delete anchor.target.selector;
    delete anchor.target.importPath;
    (canvas.threads[1] as unknown as { anchor: unknown }).anchor = {
      type: 'frame',
      frameId: 'item-button01',
      storyId: 'x',
    };
    const errors = expectErrors(canvas);
    expect(errors).toContainEqual(expect.stringMatching(/^threads\[0\]\.anchor\.target\.selector:/));
    expect(errors).toContainEqual(expect.stringMatching(/^threads\[0\]\.anchor\.target\.importPath:/));
    expect(errors).toContainEqual(expect.stringMatching(/^threads\[1\]\.anchor\.type:/));
  });

  it('rejects duplicate ids across items, threads and replies', () => {
    const canvas = fixture();
    canvas.threads[2]!.id = 'item-header01';
    canvas.threads[0]!.replies[0]!.id = 'thread-login01';
    expect(expectErrors(canvas)).toEqual([
      'threads[0].replies[0].id: duplicate id "thread-login01" (first used at threads[0].id)',
      'threads[2].id: duplicate id "item-header01" (first used at items[0].id)',
    ]);
  });
});

describe('files from older versions of the addon', () => {
  const OLDER_ERROR =
    /written by an older version of the addon .*no longer opens it\. Recreate it; see "Breaking" under 0\.2\.0 in the CHANGELOG$/;

  it.each(OLDER_FILES)('a %s file is not opened, with one error that says why', (_, file, version) => {
    const result = parseCanvasFile(olderText(file));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/^schemaVersion: /);
    expect(result.errors[0]).toMatch(OLDER_ERROR);
    expect(result.errors[0]).toContain(`file version ${version}; this version reads 3`);
  });

  it('says so even when the older file would not have been valid then either', () => {
    expect(expectErrors({ schemaVersion: 1 })).toEqual([expect.stringMatching(OLDER_ERROR)]);
    expect(expectErrors({ schemaVersion: 2, id: 'Not A Slug' })).toEqual([expect.stringMatching(OLDER_ERROR)]);
  });

  it('rejects a current file with a thread anchored to the old "canvas" type, naming the thread', () => {
    const canvas = fixture() as unknown as { threads: { anchor: unknown }[] };
    canvas.threads[1]!.anchor = { type: 'canvas' };
    expect(expectErrors(canvas)).toEqual([
      'threads[1].anchor.type: "canvas" is a name from an older version of the addon (now "collection"), and storybook-addon-colab no longer opens it. Recreate it; see "Breaking" under 0.2.0 in the CHANGELOG',
    ]);
  });

  it('does not read old fields: a version 3 file with frames, placements or a spot thread is just invalid or loses them', () => {
    const canvas = fixture() as unknown as { threads: { anchor: unknown }[] };
    canvas.threads[1]!.anchor = { type: 'position', x: 1, y: 2 };
    expect(expectErrors(canvas)).toEqual([expect.stringMatching(/^threads\[1\]\.anchor\.type:/)]);
    expect(expectErrors({ ...without(fixture(), 'items'), frames: [] })).toEqual([expect.stringMatching(/^items:/)]);
  });
});

describe('the example collections committed in .storybook/collections', () => {
  it.each(COMMITTED_EXAMPLES)(
    '"$name" is a current file that reads without errors and is written back unchanged',
    ({ text }) => {
      const result = parseCanvasFile(text);
      if (!result.ok) throw new Error(result.errors.join('\n'));
      expect(result.canvas.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);
      expect(serializeCanvasFile(result.canvas)).toBe(text);
    },
  );
});

describe('serializeCanvasFile', () => {
  it('reproduces the example file byte for byte', () => {
    expect(serializeCanvasFile(fixture())).toBe(fixtureText);
  });

  it('writes keys in schema order regardless of input order, and drops undefined fields', () => {
    const { threads, items, ...rest } = fixture();
    const reordered = { threads, ...rest, items } as CanvasFile;
    reordered.items[2]!.note = undefined;
    expect(serializeCanvasFile(reordered)).toBe(fixtureText);
  });

  it('always writes the view, even when the input left it out', () => {
    expect(serializeCanvasFile(without(fixture(), 'view') as CanvasFile)).toBe(fixtureText);
  });

  it('throws on an invalid collection instead of writing it', () => {
    expect(() => serializeCanvasFile({ ...fixture(), id: 'Bad Id' })).toThrow(/id:/);
  });
});

describe('resolveThread and reopenThread', () => {
  it('resolveThread sets status and resolvedAt without mutating the input', () => {
    const open = fixture().threads[0]!;
    const resolved = resolveThread(open, new Date('2026-11-25T16:00:00.000Z'));
    expect(resolved).toMatchObject({ status: 'resolved', resolvedAt: '2026-11-25T16:00:00.000Z' });
    expect(open.status).toBe('open');
    expect('resolvedAt' in open).toBe(false);
  });

  it('reopenThread clears resolvedAt so the result validates', () => {
    const canvas = fixture();
    const reopened = reopenThread(canvas.threads[1]!);
    expect(reopened.status).toBe('open');
    expect('resolvedAt' in reopened).toBe(false);
    canvas.threads[1] = reopened;
    expect(validateCanvasFile(canvas).ok).toBe(true);
  });
});

describe('story item edits', () => {
  const ids = (canvas: CanvasFile) => canvas.items.map((item) => item.id);

  it('addStoryItems appends by default, inserts at a clamped index, and gives new items ids', () => {
    const before = fixture();
    const { canvas, items } = addStoryItems(before, [
      { storyId: 'example-button--secondary', note: 'Compare with primary' },
      { id: 'item-mine', storyId: 'example-button--large' },
    ]);
    expect(items[0]).toEqual({
      id: expect.stringMatching(/^item-[0-9a-f]{12}$/),
      storyId: 'example-button--secondary',
      note: 'Compare with primary',
    });
    expect(items[1]).toEqual({ id: 'item-mine', storyId: 'example-button--large' });
    expect(ids(canvas)).toEqual(['item-header01', 'item-button01', 'item-page01', items[0]!.id, 'item-mine']);
    expect(ids(before)).toHaveLength(3);
    expect(validateCanvasFile(canvas).ok).toBe(true);

    expect(ids(addStoryItems(before, [{ id: 'a', storyId: 's' }], 0).canvas)[0]).toBe('a');
    expect(ids(addStoryItems(before, [{ id: 'a', storyId: 's' }], 1).canvas)[1]).toBe('a');
    expect(ids(addStoryItems(before, [{ id: 'a', storyId: 's' }], 99).canvas).at(-1)).toBe('a');
    expect(ids(addStoryItems(before, [{ id: 'a', storyId: 's' }], -5).canvas)[0]).toBe('a');
  });

  it('addStoryItems refuses an id that is taken, including twice in one call', () => {
    expect(() => addStoryItems(fixture(), [{ id: 'item-page01', storyId: 's' }])).toThrow(CanvasEditError);
    expect(() =>
      addStoryItems(fixture(), [
        { id: 'x', storyId: 's' },
        { id: 'x', storyId: 's' },
      ]),
    ).toThrow(/already in the collection/);
  });

  it('removeStoryItem removes the item, keeps threads anchored to it, and says where it was', () => {
    const { canvas, item, index } = removeStoryItem(fixture(), 'item-button01');
    expect(index).toBe(1);
    expect(item.id).toBe('item-button01');
    expect(ids(canvas)).toEqual(['item-header01', 'item-page01']);
    expect(canvas.threads).toEqual(fixture().threads);
    expect(anchoredItem(canvas, canvas.threads[2]!.anchor)).toBeUndefined();
    expect(anchoredItem(fixture(), fixture().threads[2]!.anchor)?.id).toBe('item-button01');
    expect(() => removeStoryItem(fixture(), 'nope')).toThrow(/No story item "nope"/);
    // Undo: put it back where it was.
    expect(addStoryItems(canvas, [item], index).canvas).toEqual(fixture());
  });

  it('moveStoryItem moves one item to a clamped index', () => {
    expect(ids(moveStoryItem(fixture(), 'item-page01', 0))).toEqual(['item-page01', 'item-header01', 'item-button01']);
    expect(ids(moveStoryItem(fixture(), 'item-header01', 2))).toEqual([
      'item-button01',
      'item-page01',
      'item-header01',
    ]);
    expect(ids(moveStoryItem(fixture(), 'item-header01', 99))).toEqual([
      'item-button01',
      'item-page01',
      'item-header01',
    ]);
    expect(ids(moveStoryItem(fixture(), 'item-button01', 1))).toEqual(ids(fixture()));
    expect(() => moveStoryItem(fixture(), 'nope', 0)).toThrow(CanvasEditError);
  });

  it('reorderStoryItems follows the given ids and keeps unlisted items after them in order', () => {
    expect(ids(reorderStoryItems(fixture(), ['item-page01', 'item-header01', 'item-button01']))).toEqual([
      'item-page01',
      'item-header01',
      'item-button01',
    ]);
    expect(ids(reorderStoryItems(fixture(), ['item-page01']))).toEqual([
      'item-page01',
      'item-header01',
      'item-button01',
    ]);
    expect(() => reorderStoryItems(fixture(), ['nope'])).toThrow(/No story item "nope"/);
  });

  it('setCanvasView and setCanvasDescription', () => {
    expect(setCanvasView(fixture(), 'rows').view).toBe('rows');
    expect(setCanvasDescription(fixture(), '  New  ').description).toBe('New');
    expect('description' in setCanvasDescription(fixture(), null)).toBe(false);
    expect('description' in setCanvasDescription(fixture(), '   ')).toBe(false);
  });

  it('setStoryItemNote sets, trims and removes a note', () => {
    const noted = setStoryItemNote(fixture(), 'item-page01', '  Check spacing ');
    expect(noted.items[2]).toEqual({ id: 'item-page01', storyId: 'example-page--logged-in', note: 'Check spacing' });
    expect('note' in setStoryItemNote(fixture(), 'item-header01', null).items[0]!).toBe(false);
    expect('note' in setStoryItemNote(fixture(), 'item-header01', '').items[0]!).toBe(false);
    expect(() => setStoryItemNote(fixture(), 'nope', 'x')).toThrow(CanvasEditError);
  });

  it('edits never mutate their input', () => {
    const canvas = fixture();
    const frozen = structuredClone(canvas);
    addStoryItems(canvas, [{ storyId: 's' }]);
    removeStoryItem(canvas, 'item-header01');
    moveStoryItem(canvas, 'item-header01', 2);
    reorderStoryItems(canvas, ['item-page01']);
    setStoryItemNote(canvas, 'item-header01', null);
    setCanvasDescription(canvas, null);
    expect(canvas).toEqual(frozen);
  });
});

describe('helpers', () => {
  it('createCanvasFile sets version, grid view, timestamps and empty collections', () => {
    const now = new Date('2026-11-25T12:00:00.000Z');
    expect(createCanvasFile({ id: 'sprint-12', name: 'Sprint 12', now })).toEqual({
      schemaVersion: 3,
      id: 'sprint-12',
      name: 'Sprint 12',
      view: 'grid',
      createdAt: '2026-11-25T12:00:00.000Z',
      updatedAt: '2026-11-25T12:00:00.000Z',
      items: [],
      threads: [],
    });
    expect(createCanvasFile({ id: 'a', name: 'A', description: 'About', view: 'rows' })).toMatchObject({
      description: 'About',
      view: 'rows',
    });
    expect(() => createCanvasFile({ id: 'Nope', name: 'x' })).toThrow();
  });

  it('canvasIdFromName produces valid ids', () => {
    expect(canvasIdFromName('Sprint 12 review!')).toBe('sprint-12-review');
    expect(canvasIdFromName('  Café — Höme  ')).toBe('cafe-home');
    expect(canvasIdFromName('!!!')).toBe('');
    expect(isCanvasId(canvasIdFromName('x'.repeat(300)))).toBe(true);
  });

  it('createId returns unique ids that pass validation', () => {
    const created = new Set(Array.from({ length: 1000 }, () => createId('thread')));
    expect(created.size).toBe(1000);
    const [first] = created;
    expect(first).toMatch(/^thread-[0-9a-f]{12}$/);
  });
});

describe('viewports in the file', () => {
  const base = () => createCanvasFile({ id: 'vp', name: 'Viewports', now: new Date('2026-12-03T00:00:00.000Z') });

  it('leaves files without viewports as they were (older files are unaffected)', () => {
    const canvas = base();
    expect(canvas.viewport).toBeUndefined();
    expect(serializeCanvasFile(canvas)).not.toContain('viewport');
    expect(serializeCanvasFile(fixture())).toBe(fixtureText);
  });

  it('round-trips a collection-wide viewport name and a per-story width', () => {
    let canvas = setCanvasViewport(base(), { name: 'mobile1' });
    canvas = addStoryItems(canvas, [
      { id: 'item-a', storyId: 's--a' },
      { id: 'item-b', storyId: 's--b' },
    ]).canvas;
    canvas = setStoryItemViewport(canvas, 'item-b', { width: 390 });
    const text = serializeCanvasFile(canvas);
    expect(text).toContain('"viewport": {\n    "name": "mobile1"\n  }');
    const parsed = parseCanvasFile(text);
    expect(parsed.ok && parsed.canvas.viewport).toEqual({ name: 'mobile1' });
    expect(parsed.ok && parsed.canvas.items.map((item) => item.viewport)).toEqual([undefined, { width: 390 }]);
    expect(parsed.ok && serializeCanvasFile(parsed.canvas)).toBe(text);
  });

  it('removes them with null, leaving no key behind', () => {
    let canvas = setCanvasViewport(base(), { width: 800 });
    canvas = addStoryItems(canvas, [{ id: 'item-a', storyId: 's--a', viewport: { name: 'tablet' } }]).canvas;
    canvas = setCanvasViewport(canvas, null);
    canvas = setStoryItemViewport(canvas, 'item-a', null);
    expect(canvas).not.toHaveProperty('viewport');
    expect(canvas.items[0]).toEqual({ id: 'item-a', storyId: 's--a' });
    expect(() => setStoryItemViewport(canvas, 'item-x', null)).toThrow(CanvasEditError);
  });

  it('rejects a viewport with both a name and a width, a blank name, or a width out of range', () => {
    const bad = (viewport: unknown) => validateCanvasFile({ ...base(), viewport });
    expect(bad({ name: 'mobile1', width: 320 }).ok).toBe(false);
    expect(bad({ name: '' }).ok).toBe(false);
    expect(bad({ width: 39 }).ok).toBe(false);
    expect(bad({ width: 4001 }).ok).toBe(false);
    expect(bad({ width: 390.5 }).ok).toBe(false);
    expect(bad({}).ok).toBe(false);
    expect(bad({ width: 40 }).ok).toBe(true);
    const item = validateCanvasFile({ ...base(), items: [{ id: 'item-a', storyId: 's', viewport: 'mobile1' }] });
    expect(item.ok).toBe(false);
  });

  it('compares choices', () => {
    expect(sameViewport(undefined, undefined)).toBe(true);
    expect(sameViewport({ name: 'a' }, { name: 'a' })).toBe(true);
    expect(sameViewport({ name: 'a' }, { name: 'b' })).toBe(false);
    expect(sameViewport({ width: 300 }, { width: 300 })).toBe(true);
    expect(sameViewport({ width: 300 }, { name: '300' })).toBe(false);
    expect(sameViewport({ width: 300 }, undefined)).toBe(false);
  });
});

describe('fillThreadTarget', () => {
  const bareThread = {
    id: 'thread-1',
    author: 'agent' as const,
    body: 'Is this right?',
    status: 'open' as const,
    createdAt: '2026-12-01T10:00:00.000Z',
    replies: [],
    anchor: {
      type: 'element' as const,
      itemId: 'item-1',
      target: {
        storyId: 's',
        title: 'T',
        importPath: './t.ts',
        selector: 'li:nth-of-type(3) > button',
        html: '',
        text: '',
      },
    },
  };
  const facts = {
    html: '<button>Delete</button>',
    text: 'Delete',
    role: 'button',
    name: 'Delete',
    lookAlikes: 4,
    context: 'Row C Delete',
  };

  it('tells a selector-only target from one with facts', () => {
    expect(isBareTarget(bareThread.anchor.target)).toBe(true);
    expect(isBareTarget({ ...bareThread.anchor.target, role: 'button' })).toBe(true);
    expect(isBareTarget({ ...bareThread.anchor.target, text: 'Delete' })).toBe(false);
    expect(isBareTarget({ ...bareThread.anchor.target, html: '<b></b>' })).toBe(false);
    expect(isBareTarget({ ...bareThread.anchor.target, name: 'Delete' })).toBe(false);
  });

  it('fills in a bare target, keeping its selector and story', () => {
    const filled = fillThreadTarget(bareThread, facts);
    expect(filled.anchor).toEqual({
      type: 'element',
      itemId: 'item-1',
      target: { ...bareThread.anchor.target, ...facts },
    });
    expect(validateCanvasFile({ ...createCanvasFile({ id: 'a', name: 'A' }), threads: [filled] }).ok).toBe(true);
  });

  it('leaves alone a target that has facts, and other anchors', () => {
    const once = fillThreadTarget(bareThread, facts);
    expect(fillThreadTarget(once, { html: '<i></i>', text: 'Other' })).toBe(once);
    const story = { ...bareThread, anchor: { type: 'story' as const, itemId: 'item-1', storyId: 's' } };
    expect(fillThreadTarget(story, facts)).toBe(story);
  });

  it('keeps a role the target came with', () => {
    const withRole = {
      ...bareThread,
      anchor: { ...bareThread.anchor, target: { ...bareThread.anchor.target, role: 'link' } },
    };
    const filled = fillThreadTarget(withRole, { html: '<a></a>', text: 'x', role: 'button' });
    expect(filled.anchor.type === 'element' && filled.anchor.target.role).toBe('link');
  });
});
