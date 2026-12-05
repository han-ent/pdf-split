import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { editPdf, parseHexColor, REDACT_DPI } from '../src/lib/redactPdf';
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
    const out = await editPdf(
      bytes,
      [{ kind: 'redact', pageIndex: 0, rect: { x: 40, y: 290, width: 140, height: 40 } }],
      rasterizePage,
      null,
    );
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const text = await pageTexts(out);
    expect(text[0]).not.toContain('SECRET');
    expect(text[0]).not.toContain('VISIBLE');
    expect(text[1].replace(/\s+/g, '')).toContain('KEEP');
  });

  it('covers a region with white and adds Korean text without removing other pages', async () => {
    const bytes = await sample();
    const out = await editPdf(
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
    );
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const text = await pageTexts(out);
    const flat = text.join('\n');
    expect(flat).toContain('수정됨');
    expect(flat).toContain('SECRET');
    expect(text[1]).toContain('KEEP');
  });
});
