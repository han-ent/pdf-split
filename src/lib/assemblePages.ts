import { degrees, PDFDocument, type PDFPage } from 'pdf-lib';
import { firstOutputPage, remapOutline, type OrganizeOutline } from './organizeOutline';
import type { OutlineNode } from './types';
import { writeOutline } from './outlineWrite';

export interface PageSource {
  id: string;
  bytes: Uint8Array;
  /** Outline in this source's original page numbers. */
  outline?: OrganizeOutline[];
}

/** One page in the document the user is arranging. */
export interface PagePlacement {
  sourceId: string;
  /** Zero-based page index in that source file. */
  pageIndex: number;
  /** Extra clockwise quarter-turns added on top of the page's existing rotation. */
  quarterTurns: number;
}

export function normalizeQuarters(turns: number): number {
  return ((Math.trunc(turns) % 4) + 4) % 4;
}

export function normalizeAngle(angle: number): number {
  const rounded = Math.round(angle);
  return ((rounded % 360) + 360) % 360;
}

/** Clockwise rotation after adding quarter-turns to an existing page angle. */
export function rotatedAngle(existing: number, quarterTurns: number): number {
  return normalizeAngle(existing + normalizeQuarters(quarterTurns) * 90);
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return items.slice();
  }
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function mergedOutline(sources: readonly PageSource[], placements: readonly PagePlacement[]): OutlineNode[] {
  const chunks: { page: number; nodes: OrganizeOutline[] }[] = [];
  for (const source of sources) {
    if (!source.outline || source.outline.length === 0) continue;
    const pages = firstOutputPage(placements, source.id);
    const nodes = remapOutline(source.outline, (page) => pages.get(page));
    if (nodes.length > 0) chunks.push({ page: nodes[0].page, nodes });
  }
  chunks.sort((a, b) => a.page - b.page);
  return chunks.flatMap((chunk) => chunk.nodes);
}

/**
 * Copy pages in order with pdf-lib. One copyPages call per source keeps
 * shared fonts and images shared. Text and vectors stay as PDF content.
 * Bookmarks are remapped onto the pages that remain.
 */
export async function assemblePages(
  sources: readonly PageSource[],
  placements: readonly PagePlacement[],
): Promise<Uint8Array> {
  if (placements.length === 0) throw new Error('empty');
  const loaded = new Map<string, PDFDocument>();
  for (const source of sources) {
    if (!loaded.has(source.id)) loaded.set(source.id, await PDFDocument.load(source.bytes));
  }
  const out = await PDFDocument.create();
  const indices = new Map<string, number[]>();
  for (const place of placements) {
    const list = indices.get(place.sourceId) ?? [];
    list.push(place.pageIndex);
    indices.set(place.sourceId, list);
  }
  const copied = new Map<string, PDFPage[]>();
  for (const [id, pages] of indices) {
    const src = loaded.get(id);
    if (!src) throw new Error('missing source');
    for (const index of pages) {
      if (index < 0 || index >= src.getPageCount()) throw new Error('page bounds');
    }
    copied.set(id, await out.copyPages(src, pages));
  }
  const cursor = new Map<string, number>();
  for (const place of placements) {
    const pages = copied.get(place.sourceId);
    if (!pages) throw new Error('missing source');
    const at = cursor.get(place.sourceId) ?? 0;
    cursor.set(place.sourceId, at + 1);
    const page = pages[at];
    page.setRotation(degrees(rotatedAngle(page.getRotation().angle, place.quarterTurns)));
    out.addPage(page);
  }
  const outline = mergedOutline(sources, placements);
  if (outline.length > 0) await writeOutline(out, outline);
  return out.save({ useObjectStreams: true });
}

/** Bitmap size for a thumbnail drawn at the screen's devicePixelRatio. */
export function thumbBitmapSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): { width: number; height: number } {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  return {
    width: Math.max(1, Math.round(Math.max(1, cssWidth) * dpr)),
    height: Math.max(1, Math.round(Math.max(1, cssHeight) * dpr)),
  };
}
