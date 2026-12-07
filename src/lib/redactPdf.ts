import { PDFDocument, rgb, StandardFonts, type PDFFont } from 'pdf-lib';
import { REDACT_DPI, type PdfRect, type RasterRequest, type RasterResult } from './rasterizePage';

export { REDACT_DPI };
export type { PdfRect };

export type PageMark =
  | { kind: 'redact'; pageIndex: number; rect: PdfRect }
  | {
      kind: 'note';
      pageIndex: number;
      rect: PdfRect;
      text: string;
      fontSize: number;
      color: string;
      /** White rectangle behind the text. Off means text only. */
      fill: boolean;
    };

export class PdfToolError extends Error {
  readonly code: 'font' | 'empty';

  constructor(code: 'font' | 'empty') {
    super(code);
    this.name = 'PdfToolError';
    this.code = code;
  }
}

export function normalizeRect(rect: PdfRect): PdfRect {
  const width = Math.abs(rect.width);
  const height = Math.abs(rect.height);
  return {
    x: rect.width < 0 ? rect.x + rect.width : rect.x,
    y: rect.height < 0 ? rect.y + rect.height : rect.y,
    width,
    height,
  };
}

export function parseHexColor(input: string): { r: number; g: number; b: number } | null {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(input.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return { r: ((value >> 16) & 255) / 255, g: ((value >> 8) & 255) / 255, b: (value & 255) / 255 };
}

function needsUnicode(text: string): boolean {
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) > 127) return true;
  }
  return false;
}

async function unicodeFont(doc: PDFDocument, fontBytes: Uint8Array): Promise<PDFFont> {
  const fontkit = (await import('@pdf-lib/fontkit')).default;
  doc.registerFontkit(fontkit);
  // Subsetting this font drops most Hangul outlines and leaves a few Latin letters.
  return doc.embedFont(fontBytes, { subset: false });
}

export interface NoteLine {
  text: string;
  x: number;
  y: number;
}

export interface NoteLayout {
  lines: NoteLine[];
  /** True when the box was too short for every line. */
  truncated: boolean;
}

/** Break text so each line stays inside the box, and stop at the bottom edge. */
export function layoutNoteLines(rect: PdfRect, text: string, font: PDFFont, fontSize: number): NoteLayout {
  const size = Math.max(6, Math.min(96, fontSize));
  const maxWidth = Math.max(4, rect.width - 6);
  const lines: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    let line = '';
    for (const char of paragraph) {
      const next = line + char;
      if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
        lines.push(line);
        line = char.trim() === '' ? '' : char;
      } else line = next;
    }
    lines.push(line);
  }
  const leading = size * 1.2;
  let baseline = rect.y + rect.height - size - 2;
  const placed: NoteLine[] = [];
  let truncated = false;
  for (const line of lines) {
    if (baseline < rect.y + 1) {
      if (line.trim()) truncated = true;
      continue;
    }
    if (line) placed.push({ text: line, x: rect.x + 3, y: baseline });
    baseline -= leading;
  }
  return { lines: placed, truncated };
}

export interface EditResult {
  bytes: Uint8Array;
  textTruncated: boolean;
}

/**
 * White rectangles and new text are drawn as real PDF content.
 * Pages with a redaction box are replaced by a >=300 DPI image with the boxes burned in,
 * so the covered text is no longer in the content stream.
 */
export async function editPdf(
  bytes: Uint8Array,
  marks: readonly PageMark[],
  rasterize: (request: RasterRequest) => Promise<RasterResult>,
  fontBytes: Uint8Array | null,
): Promise<EditResult> {
  if (marks.length === 0) return { bytes: Uint8Array.from(bytes), textTruncated: false };
  const src = await PDFDocument.load(Uint8Array.from(bytes), { updateMetadata: false });
  const pageCount = src.getPageCount();
  if (pageCount < 1) throw new PdfToolError('empty');

  const notes = marks.filter((mark) => mark.kind === 'note');
  let textTruncated = false;
  let latin: PDFFont | null = null;
  let unicode: PDFFont | null = null;
  if (notes.some((mark) => mark.text && !needsUnicode(mark.text))) latin = await src.embedFont(StandardFonts.Helvetica);
  if (notes.some((mark) => needsUnicode(mark.text))) {
    if (!fontBytes) throw new PdfToolError('font');
    unicode = await unicodeFont(src, fontBytes);
  }

  for (const mark of notes) {
    if (mark.pageIndex < 0 || mark.pageIndex >= pageCount) continue;
    const rect = normalizeRect(mark.rect);
    if (rect.width < 0.5 || rect.height < 0.5) continue;
    const page = src.getPage(mark.pageIndex);
    if (mark.fill) {
      page.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color: rgb(1, 1, 1),
        borderWidth: 0,
      });
    }
    const text = mark.text.trim();
    if (!text) continue;
    const font = needsUnicode(text) ? unicode : latin;
    if (!font) throw new PdfToolError('font');
    const color = parseHexColor(mark.color) ?? { r: 0, g: 0, b: 0 };
    const size = Math.max(6, Math.min(96, mark.fontSize));
    const layout = layoutNoteLines(rect, text, font, size);
    if (layout.truncated) textTruncated = true;
    for (const line of layout.lines) {
      page.drawText(line.text, {
        x: line.x,
        y: line.y,
        size,
        font,
        color: rgb(color.r, color.g, color.b),
      });
    }
  }

  const redacted = new Set(marks.filter((mark) => mark.kind === 'redact').map((mark) => mark.pageIndex));
  const working = await src.save({ useObjectStreams: true });
  if (redacted.size === 0) return { bytes: working, textTruncated };

  const base = await PDFDocument.load(working);
  const out = await PDFDocument.create();
  const kept: number[] = [];
  for (let index = 0; index < pageCount; index += 1) {
    if (!redacted.has(index)) kept.push(index);
  }
  const copied = kept.length > 0 ? await out.copyPages(base, kept) : [];
  let copiedAt = 0;
  for (let index = 0; index < pageCount; index += 1) {
    if (!redacted.has(index)) {
      out.addPage(copied[copiedAt]);
      copiedAt += 1;
      continue;
    }
    const rects = marks
      .filter((mark) => mark.kind === 'redact' && mark.pageIndex === index)
      .map((mark) => normalizeRect(mark.rect))
      .filter((rect) => rect.width >= 0.5 && rect.height >= 0.5);
    const raster = await rasterize({ pdfBytes: working, pageIndex: index, dpi: REDACT_DPI, rects });
    if (raster.jpeg.length < 4) throw new Error('raster');
    const image = await out.embedJpg(raster.jpeg);
    const page = out.addPage([raster.widthPt, raster.heightPt]);
    page.drawImage(image, { x: 0, y: 0, width: raster.widthPt, height: raster.heightPt });
  }
  return { bytes: await out.save({ useObjectStreams: true }), textTruncated };
}
