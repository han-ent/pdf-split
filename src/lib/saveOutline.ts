import { PDFDocument, PDFName } from 'pdf-lib';
import { writeOutline } from './outlineWrite';
import type { OutlineNode } from './types';

/**
 * Return a new PDF whose catalog outline is `nodes`.
 * pdf-lib copies existing page streams; pages are not redrawn.
 * An empty list removes the outline.
 */
export async function saveWithOutline(bytes: Uint8Array, nodes: readonly OutlineNode[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (doc.getPageCount() < 1) return new Uint8Array(bytes);
  if (nodes.length === 0) {
    doc.catalog.delete(PDFName.of('Outlines'));
    const mode = doc.catalog.lookup(PDFName.of('PageMode'));
    if (mode?.toString() === '/UseOutlines') doc.catalog.delete(PDFName.of('PageMode'));
  } else {
    await writeOutline(doc, nodes);
  }
  return doc.save({ updateFieldAppearances: false });
}
