import { zlibSync } from 'fflate';
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { compressPdf, pickSmaller } from '../src/lib/compressPdf';
import { encodeJpeg } from '../src/lib/jpegCodec';
import { imagePlacements } from '../src/lib/pdfImages';
import { pageTexts } from '../src/lib/pdfText';

function noisyRgba(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let state = 123456789;
  for (let index = 0; index < width * height; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[index * 4] = state & 255;
    data[index * 4 + 1] = (state >>> 8) & 255;
    data[index * 4 + 2] = (state >>> 16) & 255;
    data[index * 4 + 3] = 255;
  }
  return data;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(12 + data.length);
  const view = new DataView(body.buffer);
  view.setUint32(0, data.length);
  body.set(new TextEncoder().encode(type), 4);
  body.set(data, 8);
  view.setUint32(8 + data.length, crc32(body.subarray(4, 8 + data.length)));
  return body;
}

function crc32(data: Uint8Array): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function pngRgb(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function textPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Secret draft');
  doc.setAuthor('Clinic');
  const first = doc.addPage([300, 400]);
  first.drawText('Hello page', { x: 40, y: 340, size: 18 });
  const second = doc.addPage([300, 400]);
  second.drawText('Second page', { x: 40, y: 340, size: 18 });
  const junk = doc.context.flateStream(new Uint8Array(180_000).fill(7), { Type: 'XObject' });
  doc.context.register(junk);
  return doc.save({ useObjectStreams: false });
}

describe('imagePlacements', () => {
  it('reads the transformed size of an image Do', () => {
    const content = new TextEncoder().encode('q\n200 0 0 80 12 24 cm\n/Im0 Do\nQ\n/Im1 Do\n');
    expect(imagePlacements(content)).toEqual([
      { name: 'Im0', ctm: [200, 0, 0, 80, 12, 24], width: 200, height: 80 },
      { name: 'Im1', ctm: [1, 0, 0, 1, 0, 0], width: 1, height: 1 },
    ]);
  });
});

describe('pickSmaller', () => {
  it('keeps the original when the candidate is not smaller or not safe', () => {
    const original = Uint8Array.from([1, 2, 3]);
    const smaller = Uint8Array.from([9]);
    const larger = Uint8Array.from([1, 2, 3, 4]);
    expect(pickSmaller(original, smaller, true).keptOriginal).toBe(false);
    expect(pickSmaller(original, smaller, false).bytes).toEqual(original);
    expect(pickSmaller(original, larger, true).keptOriginal).toBe(true);
  });
});

describe('compressPdf', () => {
  it('opens, keeps both pages and their text, and does not grow', async () => {
    const bytes = await textPdf();
    const result = await compressPdf(bytes, { stripMetadata: true, imageDpi: null, jpegQuality: 75 });
    expect(result.bytes.length).toBeLessThanOrEqual(bytes.length);
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.getPageCount()).toBe(2);
    const text = await pageTexts(result.bytes);
    expect(text.map((line) => line.replace(/\s+/g, ''))).toEqual(['Hellopage', 'Secondpage']);
    if (!result.keptOriginal) {
      expect(doc.getTitle()).toBeUndefined();
      expect(result.unusedRemoved).toBeGreaterThan(0);
    }
  });

  it('downsamples a raster image and leaves the caption extractable', async () => {
    const width = 900;
    const height = 700;
    const rgba = noisyRgba(width, height);
    const jpeg = await encodeJpeg(rgba, width, height, 90);
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 500]);
    page.drawText('Caption stays', { x: 36, y: 460, size: 16 });
    const image = await doc.embedJpg(jpeg);
    page.drawImage(image, { x: 40, y: 80, width: 72, height: 56 });
    const bytes = await doc.save();

    const result = await compressPdf(bytes, { stripMetadata: false, imageDpi: 72, jpegQuality: 50 });
    expect(result.keptOriginal).toBe(false);
    expect(result.bytes.length).toBeLessThan(bytes.length);
    expect(result.imagesChanged).toBe(1);
    expect(result.imagesFailed).toBe(0);
    const opened = await PDFDocument.load(result.bytes);
    expect(opened.getPageCount()).toBe(1);
    const text = await pageTexts(result.bytes);
    expect(text[0].replace(/\s+/g, '')).toContain('Captionstays');

    const xobjects = opened.getPage(0).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xobjects) throw new Error('missing xobject');
    let found = 0;
    for (const [name] of xobjects.entries()) {
      const stream = xobjects.lookup(name);
      if (!(stream instanceof PDFRawStream)) continue;
      const width = stream.dict.lookup(PDFName.of('Width'));
      if (!(width instanceof PDFNumber)) continue;
      if (width.asNumber() > 8) found = width.asNumber();
    }
    expect(found).toBeGreaterThan(0);
    expect(found).toBeLessThanOrEqual(72);
  });

  it('downsamples a Flate image without dropping nearby text', async () => {
    const width = 640;
    const height = 480;
    const rgba = noisyRgba(width, height);
    const rgb = new Uint8Array(width * height * 3);
    for (let index = 0; index < width * height; index += 1) {
      rgb[index * 3] = rgba[index * 4];
      rgb[index * 3 + 1] = rgba[index * 4 + 1];
      rgb[index * 3 + 2] = rgba[index * 4 + 2];
    }
    const doc = await PDFDocument.create();
    const page = doc.addPage([360, 440]);
    page.drawText('Flate caption', { x: 30, y: 400, size: 16 });
    const image = await doc.embedPng(pngRgb(width, height, rgb));
    page.drawImage(image, { x: 30, y: 40, width: 144, height: 108 });
    const bytes = await doc.save();
    const result = await compressPdf(bytes, { stripMetadata: false, imageDpi: 96, jpegQuality: 45 });
    expect(result.bytes.length).toBeLessThan(bytes.length);
    const text = await pageTexts(result.bytes);
    expect(text.join('').replace(/\s+/g, '')).toContain('Flatecaption');
    expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(1);
  });

  it('shares one copy of a duplicated image', async () => {
    const jpeg = await encodeJpeg(noisyRgba(80, 60), 80, 60, 80);
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    page.drawText('Shared', { x: 40, y: 700, size: 18 });
    const first = await doc.embedJpg(jpeg);
    const second = await doc.embedJpg(jpeg);
    page.drawImage(first, { x: 40, y: 400, width: 80, height: 60 });
    page.drawImage(second, { x: 200, y: 400, width: 80, height: 60 });
    const bytes = await doc.save({ useObjectStreams: false });
    const result = await compressPdf(bytes, { stripMetadata: false, imageDpi: null, jpegQuality: 80 });
    expect(result.bytes.length).toBeLessThanOrEqual(bytes.length);
    const text = await pageTexts(result.bytes);
    expect(text[0]).toContain('Shared');
    if (!result.keptOriginal) expect(result.duplicatesMerged).toBeGreaterThan(0);
  });
});
