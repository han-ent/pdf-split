import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
  type PDFObject,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { addMark, indentMark, marksToOutline, moveSibling, renameMark, type EditMark } from '../src/lib/bookmarkEdit';
import { readOutline } from '../src/lib/outlineRead';
import { saveWithOutline } from '../src/lib/saveOutline';
import type { OutlineNode } from '../src/lib/types';

async function makePages(count: number, outline: OutlineNode[] = []): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let index = 0; index < count; index += 1) {
    const page = doc.addPage([240, 320]);
    page.drawText(`PAGE-${index + 1}-KEEP`, { x: 24, y: 280, size: 16 });
    page.drawRectangle({ x: 20, y: 40, width: 80, height: 30, borderWidth: 1 });
  }
  if (outline.length > 0) {
    const { writeOutline } = await import('../src/lib/outlineWrite');
    await writeOutline(doc, outline);
  }
  return doc.save();
}

function bytesOf(stream: { decode(): Uint8Array }): Uint8Array {
  return Uint8Array.from(stream.decode());
}

function decodedPage(doc: PDFDocument, index: number): Uint8Array {
  const contents = doc.getPage(index).node.Contents();
  if (contents instanceof PDFRawStream) return bytesOf(decodePDFRawStream(contents));
  if (contents instanceof PDFArray) {
    const parts: Uint8Array[] = [];
    for (let cursor = 0; cursor < contents.size(); cursor += 1) {
      parts.push(bytesOf(decodePDFRawStream(contents.lookup(cursor, PDFRawStream))));
    }
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.length;
    }
    return merged;
  }
  throw new Error(`unexpected contents on page ${index + 1}`);
}

function rawPage(doc: PDFDocument, index: number): Uint8Array[] {
  const contents = doc.getPage(index).node.Contents();
  if (contents instanceof PDFRawStream) return [contents.getContents()];
  if (contents instanceof PDFArray) {
    const parts: Uint8Array[] = [];
    for (let cursor = 0; cursor < contents.size(); cursor += 1) {
      parts.push(contents.lookup(cursor, PDFRawStream).getContents());
    }
    return parts;
  }
  throw new Error(`unexpected contents on page ${index + 1}`);
}

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function asciiHex(text: string): string {
  let out = '';
  for (const char of text) out += char.charCodeAt(0).toString(16).padStart(2, '0');
  return out.toUpperCase();
}

function countDescendants(node: OutlineNode): number {
  return node.children.reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}

function assertOutline(doc: PDFDocument, nodes: readonly OutlineNode[]): void {
  const outlinesRef = doc.catalog.get(PDFName.of('Outlines'));
  expect(outlinesRef).toBeInstanceOf(PDFRef);
  const outlines = doc.context.lookup(outlinesRef) as PDFDict;
  expect(outlines.lookup(PDFName.of('Type'))?.toString()).toBe('/Outlines');
  const total = nodes.reduce((sum, node) => sum + 1 + countDescendants(node), 0);
  expect(outlines.lookup(PDFName.of('Count'), PDFNumber).asNumber()).toBe(total);
  walk(doc, outlinesRef as PDFObject, outlines, nodes);
}

function walk(doc: PDFDocument, parentRef: PDFObject, parent: PDFDict, nodes: readonly OutlineNode[]): void {
  expect(nodes.length).toBeGreaterThan(0);
  let ref = parent.get(PDFName.of('First'));
  const seen: PDFObject[] = [];
  nodes.forEach((node, index) => {
    expect(ref).toBeInstanceOf(PDFRef);
    const dict = doc.context.lookup(ref) as PDFDict;
    seen.push(ref as PDFObject);
    expect(dict.get(PDFName.of('Parent'))?.toString()).toBe(parentRef.toString());
    const title = dict.lookup(PDFName.of('Title'), PDFHexString);
    expect(title.asString().startsWith('FEFF')).toBe(true);
    expect(title.decodeText()).toBe(node.title);
    const dest = dict.lookup(PDFName.of('Dest'), PDFArray);
    expect(dest.size()).toBeGreaterThanOrEqual(2);
    expect(dest.get(1).toString()).toBe('/Fit');
    expect(dest.get(0).toString()).toBe(doc.getPage(node.page - 1).ref.toString());
    if (index === 0) expect(dict.get(PDFName.of('Prev'))).toBeUndefined();
    else expect(dict.get(PDFName.of('Prev'))?.toString()).toBe(seen[index - 1].toString());
    if (node.children.length === 0) {
      expect(dict.get(PDFName.of('First'))).toBeUndefined();
      expect(dict.get(PDFName.of('Count'))).toBeUndefined();
    } else {
      expect(dict.lookup(PDFName.of('Count'), PDFNumber).asNumber()).toBe(countDescendants(node));
      walk(doc, ref as PDFObject, dict, node.children);
    }
    ref = dict.get(PDFName.of('Next'));
  });
  expect(ref).toBeUndefined();
  expect(parent.get(PDFName.of('Last'))?.toString()).toBe(seen[seen.length - 1].toString());
}

describe('outline destinations', () => {
  it('keeps an unchanged XYZ destination and falls back to Fit when the page changes', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([240, 320]);
    doc.addPage([240, 320]);
    const { writeOutline } = await import('../src/lib/outlineWrite');
    await writeOutline(doc, [
      { title: '강의', page: 2, dest: { name: 'XYZ', args: [36, 280, null] }, children: [] },
    ]);
    const original = await doc.save();
    const read = await readOutline(original);
    expect(read.flat[0]).toMatchObject({
      title: '강의',
      page: 2,
      dest: { name: 'XYZ', args: [36, 280, null] },
    });
    const saved = await saveWithOutline(original, [
      { title: '강의', page: 2, dest: read.flat[0].dest, children: [] },
    ]);
    const again = await PDFDocument.load(saved);
    const outlines = again.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const item = again.context.lookup(outlines.get(PDFName.of('First'))) as PDFDict;
    const dest = item.lookup(PDFName.of('Dest'), PDFArray);
    expect(dest.get(1).toString()).toBe('/XYZ');
    expect(dest.get(0).toString()).toBe(again.getPage(1).ref.toString());
    const moved = await saveWithOutline(original, [{ title: '강의', page: 1, children: [] }]);
    const movedDoc = await PDFDocument.load(moved);
    const movedOutline = movedDoc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const movedItem = movedDoc.context.lookup(movedOutline.get(PDFName.of('First'))) as PDFDict;
    expect(movedItem.lookup(PDFName.of('Dest'), PDFArray).get(1).toString()).toBe('/Fit');
  });
});

describe('outline write and read', () => {
  it('round-trips Korean titles, nesting, and a reorder without changing page content', async () => {
    const original = await makePages(6, [{ title: '오래됨', page: 1, children: [] }]);
    let marks: EditMark[] = [];
    marks = addMark(marks, 1, '1장 함수', 'ch1', 6);
    marks = addMark(marks, 5, '2장 미분', 'ch2', 6);
    marks = addMark(marks, 3, '1.2 극한', 'sec2', 6);
    marks = addMark(marks, 2, '1.1 정의', 'sec1', 6);
    marks = indentMark(marks, 'sec1');
    marks = indentMark(marks, 'sec2');
    marks = addMark(marks, 2, '강의', 'note', 6);
    marks = indentMark(marks, 'note');
    marks = renameMark(marks, 'ch2', '2장 미분');
    marks = moveSibling(marks, 'ch2', -1);

    expect(marks.map((mark) => [mark.level, mark.title, mark.page])).toEqual([
      [1, '2장 미분', 5],
      [1, '1장 함수', 1],
      [2, '1.1 정의', 2],
      [3, '강의', 2],
      [2, '1.2 극한', 3],
    ]);

    const tree = marksToOutline(marks);
    const saved = await saveWithOutline(original, tree);
    const read = await readOutline(saved);
    expect(read.pageCount).toBe(6);
    expect(read.flat).toEqual([
      { level: 1, title: '2장 미분', page: 5 },
      { level: 1, title: '1장 함수', page: 1 },
      { level: 2, title: '1.1 정의', page: 2 },
      { level: 3, title: '강의', page: 2 },
      { level: 2, title: '1.2 극한', page: 3 },
    ]);
    expect(read.flat.some((item) => item.title === '오래됨')).toBe(false);

    const before = await PDFDocument.load(original);
    const after = await PDFDocument.load(saved);
    assertOutline(after, tree);
    const lecture = after.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const moved = after.context.lookup(lecture.get(PDFName.of('First'))) as PDFDict;
    const chapter = after.context.lookup(moved.get(PDFName.of('Next'))) as PDFDict;
    const section = after.context.lookup(chapter.get(PDFName.of('First'))) as PDFDict;
    const nested = after.context.lookup(section.get(PDFName.of('First'))) as PDFDict;
    expect(nested.lookup(PDFName.of('Title'), PDFHexString).asString()).toBe('FEFFAC15C758');

    for (let index = 0; index < 6; index += 1) {
      expect(hex(decodedPage(after, index))).toBe(hex(decodedPage(before, index)));
      expect(rawPage(after, index).map(hex)).toEqual(rawPage(before, index).map(hex));
      const marker = asciiHex(`PAGE-${index + 1}-KEEP`);
      expect(new TextDecoder('latin1').decode(decodedPage(after, index))).toContain(marker);
    }

    const cleared = await saveWithOutline(saved, []);
    const empty = await readOutline(cleared);
    expect(empty.flat).toEqual([]);
    expect(empty.pageCount).toBe(6);
    const clearedDoc = await PDFDocument.load(cleared);
    expect(clearedDoc.catalog.get(PDFName.of('Outlines'))).toBeUndefined();
    expect(clearedDoc.catalog.get(PDFName.of('PageMode'))).toBeUndefined();
    expect(hex(decodedPage(clearedDoc, 0))).toBe(hex(decodedPage(before, 0)));
  });
});
