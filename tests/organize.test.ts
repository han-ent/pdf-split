import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  assemblePages,
  moveItem,
  rotatedAngle,
  thumbBitmapSize,
} from '../src/lib/assemblePages';
import { outlineFromFlat } from '../src/lib/organizeOutline';
import { readOutline } from '../src/lib/outlineRead';
import { writeOutline } from '../src/lib/outlineWrite';
import { pageTexts } from '../src/lib/pdfText';
import type { OutlineNode } from '../src/lib/types';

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

  it('keeps a shared image shared, so a full save stays near the original size', async () => {
    const canvas = createCanvas(640, 480);
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(640, 480);
    let state = 99;
    for (let index = 0; index < 640 * 480; index += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      pixels.data[index * 4] = state & 255;
      pixels.data[index * 4 + 1] = (state >>> 8) & 255;
      pixels.data[index * 4 + 2] = (state >>> 16) & 255;
      pixels.data[index * 4 + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const jpeg = canvas.toBuffer('image/jpeg', 80);
    const doc = await PDFDocument.create();
    const image = await doc.embedJpg(jpeg);
    const pageCount = 16;
    for (let index = 0; index < pageCount; index += 1) {
      const page = doc.addPage([360, 480]);
      page.drawText(`P${index + 1}`, { x: 24, y: 440, size: 18 });
      page.drawImage(image, { x: 30, y: 40, width: 280, height: 210 });
    }
    const bytes = await doc.save();
    const out = await assemblePages(
      [{ id: 'main', bytes }],
      Array.from({ length: pageCount }, (_, pageIndex) => ({ sourceId: 'main', pageIndex, quarterTurns: 0 })),
    );
    expect(out.length).toBeLessThanOrEqual(Math.ceil(bytes.length * 1.1));
    expect((await PDFDocument.load(out)).getPageCount()).toBe(pageCount);
  });

  it('remaps bookmarks after reorder and delete, and promotes children of a removed page', async () => {
    const outline: OutlineNode[] = [
      { title: '앞', page: 1, children: [{ title: '속', page: 2, children: [] }] },
      { title: '삭제', page: 3, children: [{ title: '남음', page: 4, children: [] }] },
    ];
    const doc = await PDFDocument.create();
    for (const label of ['A', 'B', 'C', 'D']) {
      const page = doc.addPage([300, 400]);
      page.drawText(label, { x: 40, y: 340, size: 24 });
    }
    await writeOutline(doc, outline);
    const bytes = await doc.save();
    const tree = outlineFromFlat((await readOutline(bytes)).flat);
    const out = await assemblePages(
      [{ id: 'main', bytes, outline: tree }],
      [
        { sourceId: 'main', pageIndex: 3, quarterTurns: 0 },
        { sourceId: 'main', pageIndex: 1, quarterTurns: 0 },
        { sourceId: 'main', pageIndex: 0, quarterTurns: 0 },
      ],
    );
    const read = await readOutline(out);
    expect(read.pageCount).toBe(3);
    expect(read.flat.map((item) => [item.title, item.page])).toEqual([
      ['앞', 3],
      ['속', 2],
      ['남음', 1],
    ]);
  });
});
