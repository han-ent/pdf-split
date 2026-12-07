import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import fontkit from '@pdf-lib/fontkit';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, type PDFFont } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { editPdf, layoutNoteLines, parseHexColor, REDACT_DPI, type PdfRect } from '../src/lib/redactPdf';
import { pdfjsReadOptions } from '../src/lib/pdfjsEnv';
import { rasterizePage } from '../src/lib/rasterizePage';
import { pageTexts } from '../src/lib/pdfText';

const fontBytes = new Uint8Array(readFileSync(new URL('../src/assets/NanumGothic-Regular.ttf', import.meta.url)));

async function sample(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const first = doc.addPage([300, 400]);
  first.drawText('SECRET', { x: 48, y: 300, size: 20 });
  first.drawText('VISIBLE', { x: 48, y: 80, size: 20 });
  const second = doc.addPage([300, 400]);
  second.drawText('KEEP', { x: 48, y: 200, size: 20 });
  return doc.save();
}

describe('editPdf', () => {
  it('rasterizes at 300 DPI or more', () => {
    expect(REDACT_DPI).toBeGreaterThanOrEqual(300);
    expect(parseHexColor('#112233')).toEqual({ r: 17 / 255, g: 34 / 255, b: 51 / 255 });
  });

  it('removes text under a redaction box and keeps the other page', async () => {
    const bytes = await sample();
    const out = (await editPdf(
      bytes,
      [{ kind: 'redact', pageIndex: 0, rect: { x: 40, y: 290, width: 140, height: 40 } }],
      rasterizePage,
      null,
    )).bytes;
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const text = await pageTexts(out);
    expect(text[0]).not.toContain('SECRET');
    expect(text[0]).not.toContain('VISIBLE');
    expect(text[1].replace(/\s+/g, '')).toContain('KEEP');
  });

  it('covers a region with white and adds Korean text without removing other pages', async () => {
    const bytes = await sample();
    const out = (await editPdf(
      bytes,
      [
        {
          kind: 'note',
          pageIndex: 0,
          rect: { x: 40, y: 280, width: 180, height: 48 },
          text: '수정됨',
          fontSize: 16,
          color: '#112233',
          fill: true,
        },
      ],
      rasterizePage,
      fontBytes,
    )).bytes;
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const text = await pageTexts(out);
    const flat = text.join('\n');
    expect(flat).toContain('수정됨');
    expect(flat).toContain('SECRET');
    expect(text[1]).toContain('KEEP');
  });

  it('wraps note text inside the box', async () => {
    const measure = await PDFDocument.create();
    measure.registerFontkit(fontkit);
    const font = await measure.embedFont(fontBytes, { subset: false });
    const rect = { x: 10, y: 40, width: 72, height: 140 };
    const lines = layoutNoteLines(rect, '수정된 문장 Fixed ABC', font, 16).lines;
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(font.widthOfTextAtSize(line.text, 16)).toBeLessThanOrEqual(rect.width - 6);
      expect(line.y).toBeGreaterThanOrEqual(rect.y);
      expect(line.y + 16).toBeLessThanOrEqual(rect.y + rect.height + 1);
    }
  });

  it('draws every character of a Korean note so pdf.js and poppler can see it', async () => {
    const phrase = '수정된 문장 Fixed ABC';
    const rect: PdfRect = { x: 16, y: 160, width: 500, height: 40 };
    const size = 16;
    const doc = await PDFDocument.create();
    doc.addPage([540, 260]);
    const bytes = await doc.save();
    const out = (await editPdf(
      bytes,
      [{ kind: 'note', pageIndex: 0, rect, text: phrase, fontSize: size, color: '#111111', fill: false }],
      rasterizePage,
      fontBytes,
    )).bytes;
    const text = (await pageTexts(out)).join('');
    for (const char of phrase.replaceAll(' ', '')) expect(text).toContain(char);

    const measure = await PDFDocument.create();
    measure.registerFontkit(fontkit);
    const font = await measure.embedFont(fontBytes, { subset: false });
    const lines = layoutNoteLines(rect, phrase, font, size).lines;
    const scale = 144 / 72;
    const pdfJs = await renderWithPdfJs(out, scale);
    expectGlyphs(pdfJs.rgba, pdfJs.width, 260, scale, font, size, lines);
    const popped = await renderWithPoppler(out, 144);
    expectGlyphs(popped.rgba, popped.width, 260, scale, font, size, lines);
  });

  it('warns when note text does not fit in the box', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 200]);
    const bytes = await doc.save();
    const edited = await editPdf(
      bytes,
      [
        {
          kind: 'note',
          pageIndex: 0,
          rect: { x: 20, y: 80, width: 40, height: 18 },
          text: '수정된 문장 Fixed ABC',
          fontSize: 16,
          color: '#111111',
          fill: false,
        },
      ],
      rasterizePage,
      fontBytes,
    );
    expect(edited.textTruncated).toBe(true);
    expect((await pageTexts(edited.bytes)).join('')).not.toContain('ABC');
  });

  it('embeds the Korean font once when several noted pages are copied together', async () => {
    const canvas = createCanvas(8, 8);
    canvas.getContext('2d').fillRect(0, 0, 8, 8);
    const jpeg = canvas.toBuffer('image/jpeg', 50);
    const doc = await PDFDocument.create();
    doc.addPage([400, 300]);
    doc.addPage([400, 300]);
    doc.addPage([400, 300]);
    const bytes = await doc.save();
    const edited = await editPdf(
      bytes,
      [
        { kind: 'note', pageIndex: 0, rect: { x: 20, y: 80, width: 300, height: 40 }, text: '한글', fontSize: 16, color: '#111111', fill: false },
        { kind: 'note', pageIndex: 1, rect: { x: 20, y: 80, width: 300, height: 40 }, text: '둘', fontSize: 16, color: '#111111', fill: false },
        { kind: 'redact', pageIndex: 2, rect: { x: 10, y: 10, width: 30, height: 30 } },
      ],
      async () => ({ jpeg, widthPt: 400, heightPt: 300 }),
      fontBytes,
    );
    const loaded = await PDFDocument.load(edited.bytes);
    let fontFiles = 0;
    for (const [, obj] of loaded.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      const file = obj.get(PDFName.of('FontFile2'));
      if (file instanceof PDFRef) {
        fontFiles += 1;
        const stream = loaded.context.lookup(file);
        expect(stream instanceof PDFRawStream).toBe(true);
      }
    }
    expect(fontFiles).toBe(1);
  });
});

function darkCount(rgba: Uint8Array, width: number, x0: number, y0: number, x1: number, y1: number): number {
  const height = rgba.length / 4 / width;
  const left = Math.max(0, Math.floor(x0));
  const right = Math.min(width, Math.ceil(x1));
  const top = Math.max(0, Math.floor(Math.min(y0, y1)));
  const bottom = Math.min(height, Math.ceil(Math.max(y0, y1)));
  let count = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const index = (y * width + x) * 4;
      if (rgba[index] < 140 && rgba[index + 1] < 140 && rgba[index + 2] < 140) count += 1;
    }
  }
  return count;
}

function expectGlyphs(
  rgba: Uint8Array,
  width: number,
  pageHeight: number,
  scale: number,
  font: PDFFont,
  size: number,
  lines: { text: string; x: number; y: number }[],
): void {
  for (const line of lines) {
    let x = line.x;
    for (const char of line.text) {
      const advance = font.widthOfTextAtSize(char, size);
      if (char.trim()) {
        const dark = darkCount(
          rgba,
          width,
          x * scale,
          (pageHeight - (line.y + size * 0.95)) * scale,
          (x + advance) * scale,
          (pageHeight - (line.y - size * 0.25)) * scale,
        );
        expect(dark, char).toBeGreaterThan(3);
      }
      x += advance;
    }
  }
}

async function renderWithPdfJs(bytes: Uint8Array, scale: number): Promise<{ rgba: Uint8Array; width: number }> {
  const pdfjsApi = pdfjs as unknown as {
    getDocument(src: Record<string, unknown>): {
      promise: Promise<{
        getPage(n: number): Promise<{
          getViewport(params: { scale: number }): { width: number; height: number };
          render(params: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
          cleanup(): void;
        }>;
        canvasFactory: {
          create(width: number, height: number): {
            canvas: { width: number; height: number };
            context: CanvasRenderingContext2D;
          };
          destroy(entry: unknown): void;
        };
        destroy(): Promise<void>;
      }>;
    };
  };
  const doc = await pdfjsApi.getDocument(pdfjsReadOptions(bytes)).promise;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale });
    const entry = doc.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvasContext: entry.context, viewport }).promise;
      const data = entry.context.getImageData(0, 0, entry.canvas.width, entry.canvas.height);
      return { rgba: new Uint8Array(data.data), width: entry.canvas.width };
    } finally {
      page.cleanup();
      doc.canvasFactory.destroy(entry);
    }
  } finally {
    await doc.destroy();
  }
}

async function renderWithPoppler(bytes: Uint8Array, dpi: number): Promise<{ rgba: Uint8Array; width: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'pdf-note-'));
  const pdfPath = join(dir, 'note.pdf');
  writeFileSync(pdfPath, bytes);
  execFileSync('pdftoppm', ['-png', '-r', String(dpi), '-f', '1', '-l', '1', pdfPath, join(dir, 'page')]);
  const image = await loadImage(readFileSync(join(dir, 'page-1.png')));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height);
  return { rgba: new Uint8Array(data.data), width: image.width };
}
