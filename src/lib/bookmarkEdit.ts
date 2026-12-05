import { flatToTree } from './bookmarks';
import type { FlatBookmark, OutlineDest, OutlineNode } from './types';

/** One row in the bookmark editor. `level` starts at 1. */
export interface EditMark {
  id: string;
  level: number;
  title: string;
  page: number;
  /** Destination loaded with this row. Kept only while `page` stays `sourcePage`. */
  dest?: OutlineDest;
  sourcePage?: number;
}

function copyMarks(marks: readonly EditMark[]): EditMark[] {
  return marks.map((mark) => ({ ...mark }));
}

/** Keep the first row at level 1 and never let a row nest more than one step under the previous row. */
export function normalizeMarks(marks: readonly EditMark[]): EditMark[] {
  const out: EditMark[] = [];
  marks.forEach((mark, index) => {
    const max = index === 0 ? 1 : out[index - 1].level + 1;
    const level = Math.min(Math.max(1, Math.floor(mark.level) || 1), max);
    const page = Math.max(1, Math.floor(mark.page) || 1);
    if (level === mark.level && page === mark.page) out.push(mark);
    else out.push({ ...mark, level, page });
  });
  return out;
}

export function marksFromFlat(flat: readonly FlatBookmark[], idFor: (index: number) => string): EditMark[] {
  return normalizeMarks(
    flat.map((item, index) => {
      const mark: EditMark = {
        id: idFor(index),
        level: item.level,
        title: item.title,
        page: item.page,
        sourcePage: item.page < 1 ? 1 : Math.floor(item.page),
      };
      if (item.dest) mark.dest = item.dest;
      return mark;
    }),
  );
}

export function marksToFlat(marks: readonly EditMark[]): FlatBookmark[] {
  return marks.map((mark) => {
    const item: FlatBookmark = {
      level: mark.level,
      title: mark.title,
      page: mark.page,
    };
    if (mark.dest && mark.page === (mark.sourcePage ?? mark.page)) item.dest = mark.dest;
    return item;
  });
}

export function marksToOutline(marks: readonly EditMark[]): OutlineNode[] {
  return flatToTree(marksToFlat(marks));
}

/**
 * Insertion index 0..rowCount.
 * A pointer in the upper half of a row inserts before it; the lower half inserts after it.
 * Above the first row is 0 and below the last row is rowCount.
 */
export function dropGap(pointerY: number, rows: readonly { top: number; bottom: number }[]): number {
  if (rows.length === 0) return 0;
  for (let index = 0; index < rows.length; index += 1) {
    const mid = (rows[index].top + rows[index].bottom) / 2;
    if (pointerY < mid) return index;
  }
  return rows.length;
}

/** Lower half of a row inserts after that row's whole subtree, so it stays at the same level. */
export function gapForHalf(marks: readonly { level: number }[], index: number, half: 'before' | 'after'): number {
  if (half === 'before') return Math.max(0, index);
  let end = index + 1;
  const level = marks[index]?.level ?? 1;
  while (end < marks.length && marks[end].level > level) end += 1;
  return end;
}

/**
 * Gap from pointer Y and row bands measured before the drag transform.
 * Pass bands that omit the dragged row: its translated box follows the pointer and would report a no-op.
 * The lower half of a parent lands after its children.
 */
export function gapFromBands(
  pointerY: number,
  bands: readonly { top: number; bottom: number; index: number }[],
  marks: readonly { level: number }[],
): number {
  if (bands.length === 0) return 0;
  if (pointerY < bands[0].top) return bands[0].index;
  for (const band of bands) {
    if (pointerY <= band.bottom) {
      const mid = (band.top + band.bottom) / 2;
      return gapForHalf(marks, band.index, pointerY < mid ? 'before' : 'after');
    }
  }
  const last = bands[bands.length - 1];
  return gapForHalf(marks, last.index, 'after');
}

/**
 * Insert a bookmark in page order.
 * The new row takes the following row's level so it does not adopt that row as a child.
 * Appended rows stay at level 1.
 */
export function addMark(
  marks: readonly EditMark[],
  page: number,
  title: string,
  id: string,
  pageCount?: number,
): EditMark[] {
  const limit = pageCount && pageCount > 0 ? pageCount : Number.POSITIVE_INFINITY;
  const target = Math.max(1, Math.min(limit, Math.floor(page) || 1));
  const at = marks.findIndex((mark) => mark.page > target);
  const index = at === -1 ? marks.length : at;
  const next = marks[index];
  const mark: EditMark = { id, level: next ? next.level : 1, title, page: target };
  const out = copyMarks(marks);
  out.splice(index, 0, mark);
  return normalizeMarks(out);
}

export function renameMark(marks: readonly EditMark[], id: string, title: string): EditMark[] {
  return marks.map((mark) => (mark.id === id ? { ...mark, title } : mark));
}

function blockEnd(marks: readonly EditMark[], index: number): number {
  const level = marks[index].level;
  let end = index + 1;
  while (end < marks.length && marks[end].level > level) end += 1;
  return end;
}

/** Delete a row and promote its descendants by one level. */
export function deleteMark(marks: readonly EditMark[], id: string): EditMark[] {
  const index = marks.findIndex((mark) => mark.id === id);
  if (index < 0) return copyMarks(marks);
  const level = marks[index].level;
  const next = copyMarks(marks.filter((mark) => mark.id !== id));
  for (let cursor = index; cursor < next.length && next[cursor].level > level; cursor += 1) {
    next[cursor] = { ...next[cursor], level: next[cursor].level - 1 };
  }
  return normalizeMarks(next);
}

function shiftBlock(marks: readonly EditMark[], index: number, delta: number): EditMark[] {
  const end = blockEnd(marks, index);
  return marks.map((mark, cursor) =>
    cursor >= index && cursor < end ? { ...mark, level: mark.level + delta } : mark,
  );
}

export function canIndent(marks: readonly EditMark[], id: string): boolean {
  const index = marks.findIndex((mark) => mark.id === id);
  if (index <= 0) return false;
  return marks[index].level < marks[index - 1].level + 1;
}

export function indentMark(marks: readonly EditMark[], id: string): EditMark[] {
  const index = marks.findIndex((mark) => mark.id === id);
  if (index <= 0 || !canIndent(marks, id)) return copyMarks(marks);
  return normalizeMarks(shiftBlock(marks, index, 1));
}

export function canOutdent(marks: readonly EditMark[], id: string): boolean {
  const mark = marks.find((item) => item.id === id);
  return !!mark && mark.level > 1;
}

export function outdentMark(marks: readonly EditMark[], id: string): EditMark[] {
  const index = marks.findIndex((mark) => mark.id === id);
  if (index < 0 || marks[index].level <= 1) return copyMarks(marks);
  return normalizeMarks(shiftBlock(marks, index, -1));
}

function previousSibling(marks: readonly EditMark[], index: number): number {
  const level = marks[index].level;
  let cursor = index - 1;
  while (cursor >= 0 && marks[cursor].level > level) cursor -= 1;
  if (cursor < 0 || marks[cursor].level !== level) return -1;
  return cursor;
}

function nextSibling(marks: readonly EditMark[], index: number): number {
  const end = blockEnd(marks, index);
  if (end >= marks.length || marks[end].level !== marks[index].level) return -1;
  return end;
}

export function canMoveSibling(marks: readonly EditMark[], id: string, delta: -1 | 1): boolean {
  const index = marks.findIndex((mark) => mark.id === id);
  if (index < 0) return false;
  return (delta < 0 ? previousSibling(marks, index) : nextSibling(marks, index)) >= 0;
}

function fitMovedBlock(block: EditMark[], prev: EditMark | undefined, next: EditMark | undefined): EditMark[] {
  const oldRoot = block[0].level;
  let root = oldRoot;
  if (!prev) root = 1;
  else root = Math.min(root, prev.level + 1);
  if (next && root < next.level) {
    const ceiling = prev ? prev.level + 1 : 1;
    root = Math.min(next.level, ceiling);
  }
  const delta = root - oldRoot;
  if (delta === 0) return block;
  return block.map((mark) => ({ ...mark, level: Math.max(1, mark.level + delta) }));
}

/**
 * Insert the row and its descendants at `gap` (0 = before the first row, length = after the last).
 * A gap inside the moved subtree is ignored. The block keeps its shape and does not adopt the following row.
 */
export function moveBlockTo(marks: readonly EditMark[], id: string, gap: number): EditMark[] {
  const from = marks.findIndex((mark) => mark.id === id);
  if (from < 0 || gap < 0 || gap > marks.length) return copyMarks(marks);
  const end = blockEnd(marks, from);
  if (gap >= from && gap <= end) return copyMarks(marks);
  const block = marks.slice(from, end).map((mark) => ({ ...mark }));
  const rest = marks.filter((_, index) => index < from || index >= end).map((mark) => ({ ...mark }));
  let dest = gap > from ? gap - (end - from) : gap;
  dest = Math.max(0, Math.min(rest.length, dest));
  const fitted = fitMovedBlock(block, dest > 0 ? rest[dest - 1] : undefined, dest < rest.length ? rest[dest] : undefined);
  rest.splice(dest, 0, ...fitted);
  return rest;
}

/** Swap a row and its descendants with the previous or next sibling block. */
export function moveSibling(marks: readonly EditMark[], id: string, delta: -1 | 1): EditMark[] {
  const from = marks.findIndex((mark) => mark.id === id);
  if (from < 0) return copyMarks(marks);
  if (delta < 0) {
    const target = previousSibling(marks, from);
    if (target < 0) return copyMarks(marks);
    return moveBlockTo(marks, id, target);
  }
  const target = nextSibling(marks, from);
  if (target < 0) return copyMarks(marks);
  return moveBlockTo(marks, id, blockEnd(marks, target));
}

export function pageHasMark(marks: readonly EditMark[], page: number): boolean {
  return marks.some((mark) => mark.page === page);
}
