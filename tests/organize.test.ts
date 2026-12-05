import { PDFDocument, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  assemblePages,
  moveItem,
  rotatedAngle,
  thumbBitmapSize,
} from '../src/lib/assemblePages';
import { pageTexts } from '../src/lib/pdfText';

async function labeled(labels: readonly string[], rotateFirst = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const [index, label] of labels.entries()) {
    const page = doc.addPage([320, 420]);
    page.drawText(label, { x: 48, y: 360, size: 28 });
    if (index === 0 && rotateFirst) page.setRotation(degrees(rotateFirst));
  }
  return doc.save();
}

describe('assemblePages', () => {
  it('moves items without touching the ends outside the range', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    expect(moveItem(['a'], 0, 4)).toEqual(['a']);
  });

  it('adds quarter-turns on top of an existing rotation', () => {
    expect(rotatedAngle(0, 1)).toBe(90);
    expect(rotatedAngle(90, 1)).toBe(180);
    expect(rotatedAngle(270, 2)).toBe(90);
    expect(rotatedAngle(0, -1)).toBe(270);
  });

  it('sizes thumbnail bitmaps with devicePixelRatio', () => {
    expect(thumbBitmapSize(120, 160, 2)).toEqual({ width: 240, height: 320 });
    expect(thumbBitmapSize(120, 160, 1)).toEqual({ width: 120, height: 160 });
  });

  it('reorders, rotates, and deletes pages while keeping extractable text', async () => {
    const bytes = await labeled(['Alpha', 'Bravo', 'Charlie', 'Delta'], 90);
    const out = await assemblePages([{ id: 'main', bytes }], [
      { sourceId: 'main', pageIndex: 3, quarterTurns: 0 },
      { sourceId: 'main', pageIndex: 1, quarterTurns: 1 },
      { sourceId: 'main', pageIndex: 0, quarterTurns: 1 },
    ]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getPage(0).getRotation().angle).toBe(0);
    expect(doc.getPage(1).getRotation().angle).toBe(90);
    expect(doc.getPage(2).getRotation().angle).toBe(180);
    const text = await pageTexts(out);
    expect(text.map((line) => line.replace(/\s+/g, ''))).toEqual(['Delta', 'Bravo', 'Alpha']);
  });

  it('inserts pages from a second PDF in the requested order', async () => {
    const main = await labeled(['One', 'Two']);
    const extra = await labeled(['Insert']);
    const out = await assemblePages(
      [
        { id: 'main', bytes: main },
        { id: 'extra', bytes: extra },
      ],
      [
        { sourceId: 'main', pageIndex: 0, quarterTurns: 0 },
        { sourceId: 'extra', pageIndex: 0, quarterTurns: 0 },
        { sourceId: 'main', pageIndex: 1, quarterTurns: 0 },
      ],
    );
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(3);
    const text = await pageTexts(out);
    expect(text.map((line) => line.replace(/\s+/g, ''))).toEqual(['One', 'Insert', 'Two']);
  });
});
