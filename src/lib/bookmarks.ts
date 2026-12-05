import type { BookmarkPart, FlatBookmark, OutlineNode } from './types';

/**
 * Page ranges follow pdf_tools.split_by_bookmarks.
 * The end page is the page before the next bookmark at the same level,
 * or the last page of the document. The range is then clamped into the document.
 * Pages before the first bookmark at that level are not included.
 */
export function planBookmarkSplits(
  flat: readonly FlatBookmark[],
  level: number,
  totalPages: number,
): BookmarkPart[] {
  if (totalPages < 1) return [];
  const picked: { flatIndex: number; title: string; page: number }[] = [];
  flat.forEach((item, flatIndex) => {
    if (item.level === level) picked.push({ flatIndex, title: item.title, page: item.page });
  });

  return picked.map((item, ordinal) => {
    const next = picked[ordinal + 1];
    const rawEnd = next ? next.page - 1 : totalPages;
    const start = Math.max(1, Math.min(item.page, totalPages));
    const end = Math.max(start, Math.min(rawEnd, totalPages));
    return {
      flatIndex: item.flatIndex,
      ordinal,
      title: item.title,
      start,
      end,
    };
  });
}

export function levelsIn(flat: readonly FlatBookmark[]): number[] {
  return [...new Set(flat.map((item) => item.level))].sort((a, b) => a - b);
}

/**
 * Span of one bookmark: its page through the page before the next bookmark
 * at the same level or higher. A later chapter closes a child section, so a
 * lone child does not run to the end of the document.
 */
export function sectionSpan(
  flat: readonly FlatBookmark[],
  index: number,
  totalPages: number,
): { start: number; end: number } {
  const item = flat[index];
  if (!item || totalPages < 1) return { start: 1, end: 1 };
  const start = Math.max(1, Math.min(Math.floor(item.page) || 1, totalPages));
  let end = totalPages;
  for (let cursor = index + 1; cursor < flat.length; cursor += 1) {
    if (flat[cursor].level <= item.level) {
      const next = Math.max(1, Math.min(Math.floor(flat[cursor].page) || 1, totalPages + 1));
      end = Math.min(totalPages, next - 1);
      break;
    }
  }
  return { start, end: Math.max(start, end) };
}

/**
 * Ranges for the bookmarks the user checked as output files.
 * A checked child ends the parent's file, and no file runs past its own section.
 */
export function fileRanges(
  flat: readonly FlatBookmark[],
  checked: ReadonlySet<number>,
  totalPages: number,
): BookmarkPart[] {
  const indexes: number[] = [];
  flat.forEach((_, index) => {
    if (checked.has(index)) indexes.push(index);
  });
  return indexes.map((flatIndex, ordinal) => {
    const natural = sectionSpan(flat, flatIndex, totalPages);
    let end = natural.end;
    let empty = false;
    for (let cursor = ordinal + 1; cursor < indexes.length; cursor += 1) {
      const next = flat[indexes[cursor]];
      const nextPage = Math.max(1, Math.min(Math.floor(next.page) || 1, totalPages));
      const nested = next.level > flat[flatIndex].level;
      if (nested && nextPage <= natural.start) {
        empty = true;
        break;
      }
      if (nextPage > natural.start) end = Math.min(end, nextPage - 1);
      break;
    }
    return {
      flatIndex,
      ordinal,
      title: flat[flatIndex].title,
      start: natural.start,
      end: empty ? natural.start : Math.max(natural.start, end),
      empty,
    };
  });
}

export interface SplitRow {
  flatIndex: number;
  depth: number;
  title: string;
  start: number;
  end: number;
  file: boolean;
  /** Selected, including a section that has no pages left. */
  checked: boolean;
  empty: boolean;
  ordinal: number | null;
  inside: boolean;
}

export function splitOutlineRows(
  flat: readonly FlatBookmark[],
  totalPages: number,
  checked: ReadonlySet<number>,
  expanded: ReadonlySet<number>,
  query: string,
): SplitRow[] {
  const roots = buildToc(flat, totalPages);
  const flagged = fileRanges(flat, checked, totalPages);
  const produced = flagged.filter((part) => !part.empty).map((part, ordinal) => ({ ...part, ordinal }));
  const byIndex = new Map(produced.map((part) => [part.flatIndex, part]));
  const emptyIds = new Set(flagged.filter((part) => part.empty).map((part) => part.flatIndex));
  const needle = query.trim().toLowerCase();
  const rows: SplitRow[] = [];
  const visit = (nodes: readonly TocNode[], depth: number, ownerFile: boolean) => {
    for (const node of nodes) {
      const self = !needle || node.title.toLowerCase().includes(needle);
      const childHit = !!needle && node.children.some((child) => subtreeMatches(child, needle));
      if (needle && !self && !childHit) continue;
      const file = byIndex.get(node.flatIndex);
      const isEmpty = emptyIds.has(node.flatIndex);
      const isFile = !!file;
      const range = file ?? { start: node.start, end: node.end };
      rows.push({
        flatIndex: node.flatIndex,
        depth,
        title: node.title,
        start: range.start,
        end: range.end,
        file: isFile,
        checked: isFile || isEmpty,
        empty: isEmpty,
        ordinal: file ? file.ordinal : null,
        inside: !isFile && !isEmpty && ownerFile,
      });
      const open = node.children.length > 0 && (!!childHit || expanded.has(node.flatIndex));
      if (open) visit(node.children, depth + 1, isFile || ownerFile);
    }
  };
  visit(roots, 0, false);
  return rows;
}

export function flatToTree(flat: readonly FlatBookmark[]): OutlineNode[] {
  const roots: OutlineNode[] = [];
  const stack: { level: number; node: OutlineNode }[] = [];
  for (const item of flat) {
    const node: OutlineNode = { title: item.title, page: item.page, children: [] };
    if (item.dest) node.dest = item.dest;
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) stack.pop();
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].node.children.push(node);
    stack.push({ level: item.level, node });
  }
  return roots;
}

/**
 * Bookmarks that belong inside one split file: the chosen bookmark and its
 * descendants whose pages fall in the exported range. Pages are renumbered
 * so the part starts at page 1.
 */
export function outlineForPart(
  flat: readonly FlatBookmark[],
  flatIndex: number,
  start: number,
  end: number,
): OutlineNode[] {
  const root = flat[flatIndex];
  if (!root) return [];
  const slice: FlatBookmark[] = [root];
  for (let i = flatIndex + 1; i < flat.length; i += 1) {
    if (flat[i].level <= root.level) break;
    slice.push(flat[i]);
  }
  const kept = slice.filter((item, index) => {
    if (index === 0) return true;
    return item.page >= start && item.page <= end;
  });
  const base = root.level;
  const shifted: FlatBookmark[] = kept.map((item) => ({
    level: item.level - base + 1,
    title: item.title,
    page: item.page < 1 ? 1 : item.page - start + 1,
  }));
  return flatToTree(shifted);
}

export interface TocNode {
  flatIndex: number;
  level: number;
  title: string;
  page: number;
  start: number;
  end: number;
  children: TocNode[];
}

export interface TocRow {
  node: TocNode;
  depth: number;
  expanded: boolean;
  role: 'file' | 'inside' | 'group' | 'orphan';
  ordinal: number | null;
  ownerOrdinal: number | null;
}

/** Outline tree with the same page span used when that bookmark's level is the cut. */
export function buildToc(flat: readonly FlatBookmark[], totalPages: number): TocNode[] {
  const roots: TocNode[] = [];
  const stack: { level: number; node: TocNode }[] = [];
  flat.forEach((item, flatIndex) => {
    const range = sectionSpan(flat, flatIndex, totalPages);
    const node: TocNode = {
      flatIndex,
      level: item.level,
      title: item.title,
      page: item.page,
      start: range.start,
      end: range.end,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) stack.pop();
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].node.children.push(node);
    stack.push({ level: item.level, node });
  });
  return roots;
}

/**
 * Parents to open so the chosen cut is visible.
 * Short outlines also open the cut itself, one layer of the contents inside each file.
 */
export function defaultExpandedIds(roots: readonly TocNode[], splitLevel: number, totalMarks: number): number[] {
  const ids: number[] = [];
  const visit = (nodes: readonly TocNode[]) => {
    for (const node of nodes) {
      if (node.children.length === 0) continue;
      const aboveCut = node.level < splitLevel;
      const shortOutline = totalMarks <= 36 && node.level <= splitLevel;
      if (aboveCut || shortOutline) ids.push(node.flatIndex);
      visit(node.children);
    }
  };
  visit(roots);
  return ids;
}

export function collectParentIds(roots: readonly TocNode[]): number[] {
  const ids: number[] = [];
  const visit = (nodes: readonly TocNode[]) => {
    for (const node of nodes) {
      if (node.children.length === 0) continue;
      ids.push(node.flatIndex);
      visit(node.children);
    }
  };
  visit(roots);
  return ids;
}

function subtreeMatches(node: TocNode, needle: string): boolean {
  if (node.title.toLowerCase().includes(needle)) return true;
  return node.children.some((child) => subtreeMatches(child, needle));
}

export function visibleTocRows(
  roots: readonly TocNode[],
  splitLevel: number,
  ordinalByFlatIndex: ReadonlyMap<number, number>,
  expanded: ReadonlySet<number>,
  query: string,
): TocRow[] {
  const needle = query.trim().toLowerCase();
  const filtering = needle.length > 0;
  const rows: TocRow[] = [];
  const visit = (nodes: readonly TocNode[], depth: number, ownerOrdinal: number | null) => {
    for (const node of nodes) {
      if (filtering && !subtreeMatches(node, needle)) continue;
      const ordinal = ordinalByFlatIndex.get(node.flatIndex) ?? null;
      const isFile = ordinal !== null;
      let role: TocRow['role'];
      if (isFile) role = 'file';
      else if (node.level < splitLevel) role = 'group';
      else if (ownerOrdinal !== null) role = 'inside';
      else role = 'orphan';
      const nextOwner = isFile ? ordinal : ownerOrdinal;
      const childHit = filtering && node.children.some((child) => subtreeMatches(child, needle));
      const open = node.children.length > 0 && (childHit || expanded.has(node.flatIndex));
      rows.push({
        node,
        depth,
        expanded: open,
        role,
        ordinal: isFile ? ordinal : null,
        ownerOrdinal: isFile ? ordinal : ownerOrdinal,
      });
      if (open) visit(node.children, depth + 1, nextOwner);
    }
  };
  visit(roots, 0, null);
  return rows;
}

export function offsetOutline(nodes: readonly OutlineNode[], offset: number): OutlineNode[] {
  return nodes.map((node) => {
    const next: OutlineNode = {
      title: node.title,
      page: node.page < 1 ? offset + 1 : node.page + offset,
      children: offsetOutline(node.children, offset),
    };
    if (node.dest) next.dest = node.dest;
    return next;
  });
}
