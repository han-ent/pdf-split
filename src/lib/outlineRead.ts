import type { FlatBookmark, OutlineDest } from './types';
import { loadPdfjs, type PdfjsDoc, type PdfjsOutlineItem } from './pdfjsClient';

export { setPdfWorkerSrc } from './pdfjsClient';
export type { PdfjsDoc, PdfjsPage } from './pdfjsClient';

const DOC_OPTIONS = {
  isEvalSupported: false,
  disableRange: true,
  disableStream: true,
  disableAutoFetch: true,
  useSystemFonts: true,
  verbosity: 0,
} as const;

const DEST_NAMES = new Set(['XYZ', 'FitH', 'FitV', 'FitR', 'FitB', 'FitBH', 'FitBV']);

function destName(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'name' in value && typeof value.name === 'string') return value.name;
  return '';
}

function parseDest(explicit: unknown[]): OutlineDest | undefined {
  const name = destName(explicit[1]);
  if (!DEST_NAMES.has(name)) return undefined;
  const args = explicit.slice(2).map((value) => (typeof value === 'number' ? value : null));
  return { name: name as OutlineDest['name'], args };
}

async function explicitDest(doc: PdfjsDoc, dest: unknown): Promise<unknown[] | null> {
  try {
    let explicit = dest;
    if (explicit && typeof (explicit as { then?: unknown }).then === 'function') {
      explicit = await (explicit as Promise<unknown>);
    }
    if (typeof explicit === 'string') explicit = await doc.getDestination(explicit);
    if (!Array.isArray(explicit) || explicit.length < 2) return null;
    return explicit;
  } catch {
    return null;
  }
}

async function pageFromDest(doc: PdfjsDoc, explicit: unknown[] | null): Promise<number> {
  try {
    if (!explicit || explicit.length === 0) return -1;
    const ref = explicit[0] as unknown;
    if (ref && typeof ref === 'object') {
      const index = await doc.getPageIndex(ref);
      return index + 1;
    }
    if (typeof ref === 'number' && ref >= 0) return ref + 1;
    return -1;
  } catch {
    return -1;
  }
}

async function walk(doc: PdfjsDoc, items: PdfjsOutlineItem[], level: number, out: FlatBookmark[]): Promise<void> {
  const rows = await Promise.all(
    items.map(async (item) => {
      const explicit = await explicitDest(doc, item.dest);
      const page = await pageFromDest(doc, explicit);
      const dest = explicit ? parseDest(explicit) : undefined;
      const children: FlatBookmark[] = [];
      if (item.items && item.items.length > 0) await walk(doc, item.items, level + 1, children);
      return { page, title: String(item.title ?? ''), dest, children };
    }),
  );
  for (const row of rows) {
    const mark: FlatBookmark = { level, title: row.title, page: row.page };
    if (row.dest) mark.dest = row.dest;
    out.push(mark);
    out.push(...row.children);
  }
}

/** Open one pdf.js document and read its outline. The caller owns `doc`. */
export async function openPdf(data: Uint8Array): Promise<{ doc: PdfjsDoc; pageCount: number; flat: FlatBookmark[] }> {
  const api = await loadPdfjs();
  const task = api.getDocument({ data: data.slice(), ...DOC_OPTIONS });
  const doc = await task.promise;
  try {
    const outline = (await doc.getOutline()) ?? [];
    const flat: FlatBookmark[] = [];
    await walk(doc, outline, 1, flat);
    return { doc, pageCount: doc.numPages, flat };
  } catch (err) {
    await doc.destroy();
    throw err;
  }
}

export async function readOutline(data: Uint8Array): Promise<{ pageCount: number; flat: FlatBookmark[] }> {
  const opened = await openPdf(data);
  try {
    return { pageCount: opened.pageCount, flat: opened.flat };
  } finally {
    await opened.doc.destroy();
  }
}
