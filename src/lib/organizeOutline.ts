import type { OutlineDest, OutlineNode } from './types';

export interface FlatOutlineItem {
  level: number;
  title: string;
  page: number;
  dest?: OutlineDest;
}

/** Rebuild a tree from a flat outline, keeping any stored destination. */
export function outlineFromFlat(flat: readonly FlatOutlineItem[]): OutlineNode[] {
  const roots: OutlineNode[] = [];
  const stack: { level: number; node: OutlineNode }[] = [];
  for (const item of flat) {
    const node: OutlineNode = {
      title: item.title,
      page: item.page,
      children: [],
      dest: item.dest ? { name: item.dest.name, args: item.dest.args.slice() } : undefined,
    };
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) stack.pop();
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].node.children.push(node);
    stack.push({ level: item.level, node });
  }
  return roots;
}

/**
 * Keep bookmarks whose page is still in the document and point them at the new page.
 * A bookmark whose page was removed is dropped and its children move up to its parent.
 */
export function remapOutline(
  nodes: readonly OutlineNode[],
  pageOf: (sourcePage: number) => number | undefined,
): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (const node of nodes) {
    const children = remapOutline(node.children, pageOf);
    const page = pageOf(node.page);
    if (page) out.push({ title: node.title, page, children, dest: node.dest });
    else out.push(...children);
  }
  return out;
}

export function firstOutputPage(
  placements: readonly { sourceId: string; pageIndex: number }[],
  sourceId: string,
): Map<number, number> {
  const map = new Map<number, number>();
  placements.forEach((place, index) => {
    if (place.sourceId !== sourceId) return;
    const sourcePage = place.pageIndex + 1;
    if (!map.has(sourcePage)) map.set(sourcePage, index + 1);
  });
  return map;
}
