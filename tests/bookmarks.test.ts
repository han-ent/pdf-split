import { describe, expect, it } from 'vitest';
import {
  buildToc,
  collectParentIds,
  defaultExpandedIds,
  outlineForPart,
  planBookmarkSplits,
  visibleTocRows,
} from '../src/lib/bookmarks';
import { outputFileNames, prefixWidth, sanitizeFilename } from '../src/lib/filenames';
import { readPrefixPref } from '../src/lib/prefixPref';
import { fileRanges, sectionSpan, splitOutlineRows } from '../src/lib/bookmarks';
import type { FlatBookmark } from '../src/lib/types';

const nested: FlatBookmark[] = [
  { level: 1, title: '1장', page: 1 },
  { level: 2, title: '1.1', page: 1 },
  { level: 2, title: '1.2', page: 4 },
  { level: 1, title: '2장', page: 6 },
  { level: 2, title: '2.1', page: 6 },
  { level: 3, title: '2.1.1', page: 7 },
];

describe('planBookmarkSplits', () => {
  it('uses only the chosen level as boundaries in a nested outline', () => {
    const chapters = planBookmarkSplits(nested, 1, 12);
    expect(chapters.map((part) => [part.title, part.start, part.end])).toEqual([
      ['1장', 1, 5],
      ['2장', 6, 12],
    ]);

    const sections = planBookmarkSplits(nested, 2, 12);
    expect(sections.map((part) => [part.title, part.start, part.end])).toEqual([
      ['1.1', 1, 3],
      ['1.2', 4, 5],
      ['2.1', 6, 12],
    ]);

    const leaves = planBookmarkSplits(nested, 3, 12);
    expect(leaves.map((part) => [part.title, part.start, part.end])).toEqual([['2.1.1', 7, 12]]);
  });

  it('keeps a single page when two bookmarks point at the same page', () => {
    const flat: FlatBookmark[] = [
      { level: 1, title: 'A', page: 5 },
      { level: 1, title: 'B', page: 5 },
      { level: 1, title: 'C', page: 8 },
    ];
    expect(planBookmarkSplits(flat, 1, 10).map((part) => [part.title, part.start, part.end])).toEqual([
      ['A', 5, 5],
      ['B', 5, 7],
      ['C', 8, 10],
    ]);
  });

  it('extends the last bookmark to the end of the document', () => {
    const flat: FlatBookmark[] = [{ level: 1, title: '끝', page: 3 }];
    expect(planBookmarkSplits(flat, 1, 10)).toMatchObject([{ title: '끝', start: 3, end: 10 }]);
  });

  it('omits pages before the first bookmark at that level', () => {
    const flat: FlatBookmark[] = [{ level: 1, title: '본문', page: 4 }];
    expect(planBookmarkSplits(flat, 1, 8)[0]).toMatchObject({ start: 4, end: 8 });
  });

  it('clamps bookmarks outside the document', () => {
    const flat: FlatBookmark[] = [
      { level: 1, title: '앞', page: -1 },
      { level: 1, title: '뒤', page: 99 },
    ];
    expect(planBookmarkSplits(flat, 1, 5).map((part) => [part.start, part.end])).toEqual([
      [1, 5],
      [5, 5],
    ]);
  });

  it('returns nothing for an empty level or an empty document', () => {
    expect(planBookmarkSplits(nested, 4, 12)).toEqual([]);
    expect(planBookmarkSplits(nested, 1, 0)).toEqual([]);
  });

  it('does not sort bookmarks that point backwards', () => {
    const flat: FlatBookmark[] = [
      { level: 1, title: 'A', page: 5 },
      { level: 1, title: 'B', page: 3 },
    ];
    expect(planBookmarkSplits(flat, 1, 10).map((part) => [part.title, part.start, part.end])).toEqual([
      ['A', 5, 5],
      ['B', 3, 10],
    ]);
  });
});

describe('outlineForPart', () => {
  it('keeps descendants and renumbers pages from 1', () => {
    const part = planBookmarkSplits(nested, 1, 12)[1];
    expect(outlineForPart(nested, part.flatIndex, part.start, part.end)).toEqual([
      {
        title: '2장',
        page: 1,
        children: [
          {
            title: '2.1',
            page: 1,
            children: [{ title: '2.1.1', page: 2, children: [] }],
          },
        ],
      },
    ]);
  });
});

describe('buildToc', () => {
  it('nests bookmarks and keeps each level’s split span', () => {
    const toc = buildToc(nested, 12);
    expect(toc.map((node) => [node.title, node.start, node.end])).toEqual([
      ['1장', 1, 5],
      ['2장', 6, 12],
    ]);
    expect(toc[0].children.map((node) => [node.title, node.start, node.end])).toEqual([
      ['1.1', 1, 3],
      ['1.2', 4, 5],
    ]);
    expect(toc[1].children[0].children[0]).toMatchObject({ title: '2.1.1', start: 7, end: 12 });
  });

  it('collapses a long outline to the cut and can filter without renumbering files', () => {
    const flat: FlatBookmark[] = [];
    for (let chapter = 0; chapter < 40; chapter += 1) {
      flat.push({ level: 1, title: `장 ${chapter}`, page: chapter * 10 + 1 });
      for (let section = 0; section < 8; section += 1) {
        flat.push({ level: 2, title: `절 ${chapter}.${section}`, page: chapter * 10 + 1 + section });
      }
    }
    const toc = buildToc(flat, 400);
    const ordinals = new Map(planBookmarkSplits(flat, 1, 400).map((part) => [part.flatIndex, part.ordinal]));
    const closed = visibleTocRows(toc, 1, ordinals, new Set(defaultExpandedIds(toc, 1, flat.length)), '');
    expect(closed).toHaveLength(40);
    expect(closed.every((row) => row.role === 'file' && row.depth === 0)).toBe(true);

    const found = visibleTocRows(toc, 1, ordinals, new Set(), '절 12.3');
    expect(found.map((row) => row.node.title)).toEqual(['장 12', '절 12.3']);
    expect(found[0]).toMatchObject({ role: 'file', ordinal: 12, expanded: true });
    expect(found[1]).toMatchObject({ role: 'inside', ownerOrdinal: 12, ordinal: null });
  });

  it('shows the chosen level as files and hides collapsed descendants', () => {
    const toc = buildToc(nested, 12);
    const ordinals = new Map(planBookmarkSplits(nested, 1, 12).map((part) => [part.flatIndex, part.ordinal]));
    const collapsed = visibleTocRows(toc, 1, ordinals, new Set(), '');
    expect(collapsed.map((row) => row.node.title)).toEqual(['1장', '2장']);

    const open = visibleTocRows(toc, 1, ordinals, new Set([toc[0].flatIndex]), '');
    expect(open.map((row) => [row.node.title, row.role, row.ordinal, row.ownerOrdinal])).toEqual([
      ['1장', 'file', 0, 0],
      ['1.1', 'inside', null, 0],
      ['1.2', 'inside', null, 0],
      ['2장', 'file', 1, 1],
    ]);
    expect(collectParentIds(toc).length).toBeGreaterThan(0);
  });
});

describe('filename prefix preference', () => {
  it('stays off and starts at 00 until the user stores a choice', () => {
    expect(readPrefixPref(null, null)).toEqual({ on: false, start: 0 });
    expect(readPrefixPref('0', '0')).toEqual({ on: false, start: 0 });
    expect(readPrefixPref('1', '1')).toEqual({ on: true, start: 1 });
    expect(readPrefixPref('yes', '2')).toEqual({ on: false, start: 0 });
  });
});

describe('section spans and checked files', () => {
  const lecture: FlatBookmark[] = [
    { level: 1, title: '서론', page: 1 },
    { level: 2, title: '기존 2.1', page: 5 },
    { level: 1, title: '본론', page: 10 },
  ];

  it('closes a child at the next chapter instead of the document end', () => {
    expect(sectionSpan(lecture, 1, 20)).toEqual({ start: 5, end: 9 });
    expect(sectionSpan(lecture, 0, 20)).toEqual({ start: 1, end: 9 });
    expect(sectionSpan(lecture, 2, 20)).toEqual({ start: 10, end: 20 });
  });

  it('shrinks the parent file when a child is also an output file', () => {
    const both = fileRanges(lecture, new Set([0, 1]), 20);
    expect(both.map((part) => [part.title, part.start, part.end])).toEqual([
      ['서론', 1, 4],
      ['기존 2.1', 5, 9],
    ]);
    const parentOnly = splitOutlineRows(lecture, 20, new Set([0, 2]), new Set([0]), '');
    const child = parentOnly.find((row) => row.title === '기존 2.1');
    expect(child).toMatchObject({ file: false, inside: true, start: 5, end: 9 });
    expect(parentOnly.find((row) => row.title === '서론')).toMatchObject({ file: true, start: 1, end: 9 });
  });

  it('warns when a checked child starts on the parent page', () => {
    const flat: FlatBookmark[] = [
      { level: 1, title: '서론', page: 1 },
      { level: 2, title: '같은쪽', page: 1 },
      { level: 1, title: '본론', page: 5 },
    ];
    const parts = fileRanges(flat, new Set([0, 1, 2]), 10);
    expect(parts.find((part) => part.title === '서론')).toMatchObject({ empty: true });
    expect(parts.find((part) => part.title === '같은쪽')).toMatchObject({ empty: false, start: 1, end: 4 });
    const rows = splitOutlineRows(flat, 10, new Set([0, 1, 2]), new Set([0]), '');
    expect(rows.find((row) => row.title === '서론')).toMatchObject({ checked: true, empty: true, file: false });
    expect(rows.find((row) => row.title === '같은쪽')).toMatchObject({ file: true, ordinal: 0 });
  });
});

describe('sanitizeFilename', () => {
  it('replaces illegal characters and trims dots', () => {
    expect(sanitizeFilename('a/b:c*?.pdf')).toBe('a_b_c__.pdf');
    expect(sanitizeFilename('  ..제1장.. ')).toBe('제1장');
    expect(sanitizeFilename('...')).toBe('untitled');
    expect(sanitizeFilename('   ')).toBe('untitled');
    expect(sanitizeFilename('a\nb')).toBe('a_b');
    expect(sanitizeFilename('가'.repeat(151))).toBe('가'.repeat(150));
  });

  it('numbers files and avoids collisions the way the desktop app does', () => {
    expect(outputFileNames(['극한', '미분'], true)).toEqual(['00_극한.pdf', '01_미분.pdf']);
    expect(outputFileNames(['00_Contents', '본문'], true)).toEqual(['00_Contents.pdf', '01_본문.pdf']);
    expect(outputFileNames(['극한', '미분'], true, 'untitled', 1)).toEqual(['01_극한.pdf', '02_미분.pdf']);
    expect(prefixWidth(100, 0)).toBe(2);
    expect(prefixWidth(101, 0)).toBe(3);
    expect(prefixWidth(100, 1)).toBe(3);
    expect(outputFileNames(['A', 'B'], true, 'untitled', 0)[0]).toBe('00_A.pdf');
    const many = Array.from({ length: 101 }, (_, index) => `t${index}`);
    expect(outputFileNames(many, true)[0]).toBe('000_t0.pdf');
    expect(outputFileNames(many, true)[100]).toBe('100_t100.pdf');
    expect(outputFileNames(['foo/bar', 'foo\\bar'], false)).toEqual(['foo_bar.pdf', 'foo_bar_2.pdf']);
    expect(outputFileNames(['A', 'A', 'A'], false)).toEqual(['A.pdf', 'A_2.pdf', 'A_2_3.pdf']);
  });
});
