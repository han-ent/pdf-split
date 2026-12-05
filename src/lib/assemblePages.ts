import { degrees, PDFDocument } from 'pdf-lib';

export interface PageSource {
  id: string;
  bytes: Uint8Array;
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

/**
 * Copy pages in order with pdf-lib. Text and vectors stay as PDF content;
 * nothing is rasterized.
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
  for (const place of placements) {
    const src = loaded.get(place.sourceId);
    if (!src) throw new Error('missing source');
    if (place.pageIndex < 0 || place.pageIndex >= src.getPageCount()) throw new Error('page bounds');
    const [page] = await out.copyPages(src, [place.pageIndex]);
    page.setRotation(degrees(rotatedAngle(page.getRotation().angle, place.quarterTurns)));
    out.addPage(page);
  }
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
