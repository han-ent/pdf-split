export interface OrganizeOutline {
  title: string;
  /** 1-based page in the document this node was read from, then the output page after remap. */
  page: number;
  children: OrganizeOutline[];
  dest?: { name: string; args: Array<number | null> };
}

export interface FlatOutlineItem {
  level: number;
  title: string;
  page: number;
  dest?: { name: string; args: Array<number | null> };
}

/** Rebuild a tree from a flat outline, keeping any stored destination. */
export function outlineFromFlat(flat: readonly FlatOutlineItem[]): OrganizeOutline[] {
  const roots: OrganizeOutline[] = [];
  const stack: { level: number; node: OrganizeOutline }[] = [];
  for (const item of flat) {
    const node: OrganizeOutline = {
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
  nodes: readonly OrganizeOutline[],
  pageOf: (sourcePage: number) => number | undefined,
): OrganizeOutline[] {
  const out: OrganizeOutline[] = [];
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
