import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFPage,
} from 'pdf-lib';
import { decode as decodeJpeg, encode as encodeJpeg } from 'jpeg-js';

type Mat = [number, number, number, number, number, number];

const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

function multiply(current: Mat, operand: Mat): Mat {
  const [a, b, c, d, e, f] = current;
  const [oa, ob, oc, od, oe, of] = operand;
  return [
    a * oa + c * ob,
    b * oa + d * ob,
    a * oc + c * od,
    b * oc + d * od,
    a * oe + c * of + e,
    b * oe + d * of + f,
  ];
}

function nameText(name: PDFName): string {
  const raw = name.asString();
  return raw.startsWith('/') ? raw.slice(1) : raw;
}

function isNamed(value: unknown, expected: string): boolean {
  return value instanceof PDFName && nameText(value) === expected;
}

function latin(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

function decodePdfName(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '#' && /^[0-9A-Fa-f]{2}$/.test(raw.slice(i + 1, i + 3))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else out += raw[i];
  }
  return out;
}

export interface ImagePlacement {
  name: string;
  ctm: Mat;
  width: number;
  height: number;
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

type Operand = { kind: 'num'; value: number } | { kind: 'name'; value: string };

/**
 * Find image `Do` operators and the size of the unit square after the current
 * transformation matrix. Image XObjects are painted into that 1×1 square.
 */
export function imagePlacements(content: Uint8Array, initial: Mat = IDENTITY): ImagePlacement[] {
  const found: ImagePlacement[] = [];
  let ctm = initial;
  const stack: Mat[] = [];
  const operands: Operand[] = [];
  let i = 0;
  let depth = 0;
  const n = content.length;

  const skipSpace = () => {
    while (i < n) {
      if (content[i] === 37) {
        while (i < n && content[i] !== 10 && content[i] !== 13) i += 1;
        continue;
      }
      if (!WS.has(content[i])) return;
      i += 1;
    }
  };

  const skipString = () => {
    i += 1;
    let parens = 1;
    while (i < n && parens > 0) {
      if (content[i] === 92) {
        i += 1;
        if (i >= n) return;
        if (content[i] >= 48 && content[i] <= 55) {
          i += 1;
          let taken = 1;
          while (taken < 3 && i < n && content[i] >= 48 && content[i] <= 55) {
            i += 1;
            taken += 1;
          }
          continue;
        }
        i += 1;
        continue;
      }
      if (content[i] === 40) parens += 1;
      else if (content[i] === 41) parens -= 1;
      i += 1;
    }
  };

  const readNumber = (): number | null => {
    const start = i;
    if (content[i] === 43 || content[i] === 45) i += 1;
    let digits = false;
    while (i < n && content[i] >= 48 && content[i] <= 57) {
      digits = true;
      i += 1;
    }
    if (i < n && content[i] === 46) {
      i += 1;
      while (i < n && content[i] >= 48 && content[i] <= 57) {
        digits = true;
        i += 1;
      }
    }
    if (!digits) {
      i = start;
      return null;
    }
    const value = Number(latin(content.subarray(start, i)));
    return Number.isFinite(value) ? value : null;
  };

  while (i < n) {
    skipSpace();
    if (i >= n) break;
    const byte = content[i];
    if (byte === 40) {
      skipString();
      continue;
    }
    if (byte === 60 && content[i + 1] === 60) {
      depth += 1;
      i += 2;
      continue;
    }
    if (byte === 62 && content[i + 1] === 62) {
      depth = Math.max(0, depth - 1);
      i += 2;
      continue;
    }
    if (byte === 60) {
      i += 1;
      while (i < n && content[i] !== 62) i += 1;
      if (i < n) i += 1;
      continue;
    }
    if (byte === 91) {
      depth += 1;
      i += 1;
      continue;
    }
    if (byte === 93) {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    if (byte === 47) {
      i += 1;
      const start = i;
      while (i < n && !WS.has(content[i]) && !DELIM.has(content[i])) i += 1;
      if (depth === 0) operands.push({ kind: 'name', value: decodePdfName(latin(content.subarray(start, i))) });
      continue;
    }
    const number = readNumber();
    if (number !== null) {
      if (depth === 0) operands.push({ kind: 'num', value: number });
      continue;
    }
    const start = i;
    while (i < n && !WS.has(content[i]) && !DELIM.has(content[i])) i += 1;
    if (start === i) {
      i += 1;
      continue;
    }
    if (depth !== 0) continue;
    const op = latin(content.subarray(start, i));
    if (op === 'q') stack.push([...ctm]);
    else if (op === 'Q') ctm = stack.pop() ?? [...IDENTITY];
    else if (op === 'cm') {
      const nums = operands.slice(-6);
      if (nums.length === 6 && nums.every((item) => item.kind === 'num')) {
        const values = nums.map((item) => item.value) as unknown as Mat;
        ctm = multiply(ctm, values);
      }
    } else if (op === 'Do') {
      const name = [...operands].reverse().find((item) => item.kind === 'name');
      if (name && name.kind === 'name') {
        found.push({
          name: name.value,
          ctm: [...ctm],
          width: Math.hypot(ctm[0], ctm[1]),
          height: Math.hypot(ctm[2], ctm[3]),
        });
      }
    } else if (op === 'BI') {
      const marker = latin(content.subarray(i, Math.min(n, i + 8)));
      const id = marker.indexOf('ID');
      if (id >= 0) i += id + 2;
      if (i < n && WS.has(content[i])) i += 1;
      while (i + 1 < n) {
        if ((WS.has(content[i - 1]) || content[i - 1] === undefined) && content[i] === 69 && content[i + 1] === 73) {
          i += 2;
          break;
        }
        i += 1;
      }
    }
    operands.length = 0;
  }
  return found;
}

function streamBytes(stream: PDFStream): Uint8Array {
  if (stream instanceof PDFRawStream) {
    try {
      return decodePDFRawStream(stream).decode();
    } catch {
      return stream.contents;
    }
  }
  return stream.getContents();
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function contentStreams(page: PDFPage): PDFStream[] {
  const contents = page.node.Contents();
  if (!contents) return [];
  if (contents instanceof PDFArray) {
    const streams: PDFStream[] = [];
    for (let index = 0; index < contents.size(); index += 1) {
      const item = contents.lookup(index);
      if (item instanceof PDFStream) streams.push(item);
    }
    return streams;
  }
  return contents instanceof PDFStream ? [contents] : [];
}

interface ImageUse {
  ref: PDFRef;
  stream: PDFRawStream;
  displayWidth: number;
  displayHeight: number;
}

function refKey(ref: PDFRef): string {
  return `${ref.objectNumber}R${ref.generationNumber}`;
}

function xobjectStream(resources: PDFDict, name: string): PDFStream | undefined {
  const dict = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!dict) return undefined;
  const object = dict.lookup(PDFName.of(name));
  return object instanceof PDFStream ? object : undefined;
}

function formMatrix(dict: PDFDict): Mat {
  const matrix = dict.lookup(PDFName.of('Matrix'));
  if (!(matrix instanceof PDFArray) || matrix.size() < 6) return [...IDENTITY];
  const values: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    const item = matrix.lookup(index);
    values.push(item instanceof PDFNumber ? item.asNumber() : 0);
  }
  return values as unknown as Mat;
}

function remember(uses: Map<string, ImageUse>, ref: PDFRef, stream: PDFRawStream, width: number, height: number): void {
  const key = refKey(ref);
  const existing = uses.get(key);
  if (!existing) {
    uses.set(key, { ref, stream, displayWidth: width, displayHeight: height });
    return;
  }
  existing.displayWidth = Math.max(existing.displayWidth, width);
  existing.displayHeight = Math.max(existing.displayHeight, height);
}

function walkContent(
  doc: PDFDocument,
  bytes: Uint8Array,
  resources: PDFDict,
  ctm: Mat,
  depth: number,
  uses: Map<string, ImageUse>,
  fallback: { width: number; height: number },
  seenForms: Set<string>,
): void {
  if (depth > 5) return;
  let placements: ImagePlacement[] = [];
  try {
    placements = imagePlacements(bytes, ctm);
  } catch {
    placements = [];
  }
  for (const placement of placements) {
    const stream = xobjectStream(resources, placement.name);
    if (!stream) continue;
    const subtype = stream.dict.lookup(PDFName.of('Subtype'));
    const raw = resources.lookupMaybe(PDFName.of('XObject'), PDFDict)?.get(PDFName.of(placement.name));
    const ref = raw instanceof PDFRef ? raw : doc.context.getObjectRef(stream);
    if (!ref || !(stream instanceof PDFRawStream)) continue;
    if (isNamed(subtype, 'Image')) {
      const width = placement.width > 0 ? placement.width : fallback.width;
      const height = placement.height > 0 ? placement.height : fallback.height;
      remember(uses, ref, stream, width, height);
    } else if (isNamed(subtype, 'Form')) {
      const key = refKey(ref);
      if (seenForms.has(key)) continue;
      seenForms.add(key);
      const nested = stream.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources;
      walkContent(
        doc,
        streamBytes(stream),
        nested,
        multiply(placement.ctm, formMatrix(stream.dict)),
        depth + 1,
        uses,
        fallback,
        seenForms,
      );
    }
  }
  const dict = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!dict || placements.length > 0) return;
  for (const [name, value] of dict.entries()) {
    const stream = dict.lookup(name);
    if (!(stream instanceof PDFRawStream) || !isNamed(stream.dict.lookup(PDFName.of('Subtype')), 'Image')) continue;
    const ref = value instanceof PDFRef ? value : doc.context.getObjectRef(stream);
    if (ref) remember(uses, ref, stream, fallback.width, fallback.height);
  }
}

function collectUses(doc: PDFDocument): Map<string, ImageUse> {
  const uses = new Map<string, ImageUse>();
  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    if (!resources) continue;
    const bytes = concatBytes(contentStreams(page).map(streamBytes));
    walkContent(
      doc,
      bytes,
      resources,
      IDENTITY,
      0,
      uses,
      { width: page.getWidth(), height: page.getHeight() },
      new Set(),
    );
  }
  return uses;
}

function filtersOf(dict: PDFDict): string[] {
  const filter = dict.lookup(PDFName.of('Filter'));
  if (filter instanceof PDFName) return [nameText(filter)];
  if (filter instanceof PDFArray) {
    const names: string[] = [];
    for (let index = 0; index < filter.size(); index += 1) {
      const item = filter.lookup(index);
      if (item instanceof PDFName) names.push(nameText(item));
    }
    return names;
  }
  return [];
}

function colorSpaceOf(dict: PDFDict): 'DeviceRGB' | 'DeviceGray' | null {
  const space = dict.lookup(PDFName.of('ColorSpace'));
  if (!(space instanceof PDFName)) return null;
  const name = nameText(space);
  if (name === 'DeviceRGB') return 'DeviceRGB';
  if (name === 'DeviceGray') return 'DeviceGray';
  return null;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dlu = Math.abs(estimate - upLeft);
  if (dl <= du && dl <= dlu) return left;
  if (du <= dlu) return up;
  return upLeft;
}

function undoPredictor(data: Uint8Array, width: number, colors: number, predictor: number): Uint8Array | null {
  if (predictor <= 1) return data;
  if (predictor < 10 || predictor > 15) return null;
  const rowBytes = width * colors;
  const stride = rowBytes + 1;
  if (rowBytes < 1 || data.length % stride !== 0) return null;
  const rows = data.length / stride;
  const out = new Uint8Array(rows * rowBytes);
  const previous = new Uint8Array(rowBytes);
  for (let row = 0; row < rows; row += 1) {
    const filter = data[row * stride];
    const source = data.subarray(row * stride + 1, row * stride + 1 + rowBytes);
    const target = out.subarray(row * rowBytes, (row + 1) * rowBytes);
    for (let col = 0; col < rowBytes; col += 1) {
      const left = col >= colors ? target[col - colors] : 0;
      const up = previous[col];
      const upLeft = col >= colors ? previous[col - colors] : 0;
      const value = source[col];
      if (filter === 0) target[col] = value;
      else if (filter === 1) target[col] = (value + left) & 255;
      else if (filter === 2) target[col] = (value + up) & 255;
      else if (filter === 3) target[col] = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) target[col] = (value + paeth(left, up, upLeft)) & 255;
      else return null;
    }
    previous.set(target);
  }
  return out;
}

function samplesToRgba(samples: Uint8Array, width: number, height: number, colors: number): Uint8Array | null {
  const count = width * height;
  if (colors !== 1 && colors !== 3) return null;
  if (samples.length < count * colors) return null;
  const rgba = new Uint8Array(count * 4);
  for (let index = 0; index < count; index += 1) {
    if (colors === 1) {
      const gray = samples[index];
      rgba[index * 4] = gray;
      rgba[index * 4 + 1] = gray;
      rgba[index * 4 + 2] = gray;
    } else {
      rgba[index * 4] = samples[index * 3];
      rgba[index * 4 + 1] = samples[index * 3 + 1];
      rgba[index * 4 + 2] = samples[index * 3 + 2];
    }
    rgba[index * 4 + 3] = 255;
  }
  return rgba;
}

function decodeRaster(stream: PDFRawStream): { rgba: Uint8Array; width: number; height: number } | null {
  const dict = stream.dict;
  if (dict.has(PDFName.of('ImageMask')) || dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('Decode'))) return null;
  const width = dict.lookup(PDFName.of('Width'));
  const height = dict.lookup(PDFName.of('Height'));
  if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber)) return null;
  const pixelW = width.asNumber();
  const pixelH = height.asNumber();
  if (pixelW < 1 || pixelH < 1 || pixelW > 20000 || pixelH > 20000) return null;
  const filters = filtersOf(dict);
  if (filters.length === 1 && filters[0] === 'DCTDecode') {
    try {
      const decoded = decodeJpeg(stream.contents, {
        useTArray: true,
        formatAsRGBA: true,
        tolerantDecoding: true,
        maxResolutionInMP: 80,
      });
      return { rgba: decoded.data, width: decoded.width, height: decoded.height };
    } catch {
      return null;
    }
  }
  if (filters.length > 1) return null;
  if (filters.length === 1 && filters[0] !== 'FlateDecode') return null;
  const space = colorSpaceOf(dict);
  if (!space) return null;
  const bits = dict.lookup(PDFName.of('BitsPerComponent'));
  if (bits instanceof PDFNumber && bits.asNumber() !== 8) return null;
  let raw: Uint8Array;
  try {
    raw = filters.length === 0 ? stream.contents : decodePDFRawStream(stream).decode();
  } catch {
    return null;
  }
  const colors = space === 'DeviceGray' ? 1 : 3;
  let predictor = 1;
  const parms = dict.lookup(PDFName.of('DecodeParms'));
  if (parms instanceof PDFDict) {
    const value = parms.lookup(PDFName.of('Predictor'));
    if (value instanceof PDFNumber) predictor = value.asNumber();
  } else if (parms) return null;
  const samples = undoPredictor(raw, pixelW, colors, predictor);
  if (!samples) return null;
  const rgba = samplesToRgba(samples, pixelW, pixelH, colors);
  if (!rgba) return null;
  return { rgba, width: pixelW, height: pixelH };
}

function resizeRgba(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src;
  const dst = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    const y0 = Math.floor((y * sh) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x += 1) {
      const x0 = Math.floor((x * sw) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      const yStop = Math.min(sh, y1);
      const xStop = Math.min(sw, x1);
      for (let yy = y0; yy < yStop; yy += 1) {
        for (let xx = x0; xx < xStop; xx += 1) {
          const index = (yy * sw + xx) * 4;
          r += src[index];
          g += src[index + 1];
          b += src[index + 2];
          count += 1;
        }
      }
      const out = (y * dw + x) * 4;
      const safe = Math.max(1, count);
      dst[out] = r / safe;
      dst[out + 1] = g / safe;
      dst[out + 2] = b / safe;
      dst[out + 3] = 255;
    }
  }
  return dst;
}

async function digest(data: Uint8Array): Promise<string> {
  const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const hash = await crypto.subtle.digest('SHA-256', copy);
  let text = '';
  for (const byte of new Uint8Array(hash)) text += byte.toString(16).padStart(2, '0');
  return text;
}

function imageIdentity(stream: PDFRawStream): string {
  const dict = stream.dict;
  const width = dict.lookup(PDFName.of('Width'));
  const height = dict.lookup(PDFName.of('Height'));
  const bits = dict.lookup(PDFName.of('BitsPerComponent'));
  const space = dict.lookup(PDFName.of('ColorSpace'));
  return [
    width instanceof PDFNumber ? width.asNumber() : 0,
    height instanceof PDFNumber ? height.asNumber() : 0,
    bits instanceof PDFNumber ? bits.asNumber() : 0,
    space instanceof PDFName ? nameText(space) : '',
    filtersOf(dict).join(','),
    dict.has(PDFName.of('SMask')) ? 'mask' : '',
  ].join('|');
}

/** Point identical image XObjects at one object so the extras can be dropped. */
export async function dedupeImages(doc: PDFDocument): Promise<number> {
  const canonical = new Map<string, PDFRef>();
  let merged = 0;
  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xobjects) continue;
    for (const [name, value] of xobjects.entries()) {
      const stream = xobjects.lookup(name);
      if (!(stream instanceof PDFRawStream) || !isNamed(stream.dict.lookup(PDFName.of('Subtype')), 'Image')) continue;
      const ref = value instanceof PDFRef ? value : doc.context.getObjectRef(stream);
      if (!ref) continue;
      const key = `${imageIdentity(stream)}|${await digest(stream.contents)}`;
      const first = canonical.get(key);
      if (!first) {
        canonical.set(key, ref);
        continue;
      }
      if (first.objectNumber === ref.objectNumber && first.generationNumber === ref.generationNumber) continue;
      xobjects.set(name, first);
      merged += 1;
    }
  }
  return merged;
}

function targetPixels(displayPt: number, pixels: number, dpi: number): number {
  const needed = Math.max(1, Math.round((Math.max(displayPt, 1) / 72) * dpi));
  return Math.min(pixels, needed);
}

/**
 * Downsample embedded raster images above `dpi` and re-encode them as JPEG.
 * Text and vector content streams are left alone. Images we cannot decode,
 * or that would not get smaller, stay as they are.
 */
export async function downsampleImages(doc: PDFDocument, dpi: number, quality: number): Promise<number> {
  const uses = collectUses(doc);
  let changed = 0;
  const jpegQuality = Math.max(1, Math.min(100, Math.round(quality)));
  for (const use of uses.values()) {
    const decoded = decodeRaster(use.stream);
    if (!decoded) continue;
    const nextW = targetPixels(use.displayWidth, decoded.width, dpi);
    const nextH = targetPixels(use.displayHeight, decoded.height, dpi);
    const shrinking = nextW < decoded.width || nextH < decoded.height;
    const filters = filtersOf(use.stream.dict);
    const alreadyJpeg = filters.length === 1 && filters[0] === 'DCTDecode';
    const pixels = decoded.width * decoded.height;
    if (!shrinking && alreadyJpeg && use.stream.contents.length < 80_000) continue;
    if (!shrinking && !alreadyJpeg && pixels < 250_000) continue;
    try {
      const rgba = resizeRgba(decoded.rgba, decoded.width, decoded.height, nextW, nextH);
      const encoded = encodeJpeg({ data: rgba, width: nextW, height: nextH }, jpegQuality);
      if (encoded.data.length >= use.stream.contents.length) continue;
      const replacement = doc.context.stream(encoded.data, {
        Type: 'XObject',
        Subtype: 'Image',
        Width: nextW,
        Height: nextH,
        ColorSpace: 'DeviceRGB',
        BitsPerComponent: 8,
        Filter: 'DCTDecode',
      });
      doc.context.assign(use.ref, replacement);
      changed += 1;
    } catch {
      /* Keep this image. */
    }
  }
  return changed;
}

function visitObject(object: unknown, seen: WeakSet<object>, mark: (ref: PDFRef) => void): void {
  if (!object || typeof object !== 'object') return;
  if (seen.has(object)) return;
  seen.add(object);
  if (object instanceof PDFRef) {
    mark(object);
    return;
  }
  if (object instanceof PDFArray) {
    for (let index = 0; index < object.size(); index += 1) visitObject(object.get(index), seen, mark);
    return;
  }
  if (object instanceof PDFStream) {
    visitObject(object.dict, seen, mark);
    return;
  }
  if (object instanceof PDFDict) {
    for (const [, value] of object.entries()) visitObject(value, seen, mark);
  }
}

/** Delete indirect objects nothing reachable from the catalog still points at. */
export function dropUnreferenced(doc: PDFDocument): number {
  const reached = new Set<string>();
  const seen = new WeakSet<object>();
  const mark = (ref: PDFRef) => {
    const key = refKey(ref);
    if (reached.has(key)) return;
    reached.add(key);
    visitObject(doc.context.lookup(ref), seen, mark);
  };
  const root = doc.context.trailerInfo.Root;
  const info = doc.context.trailerInfo.Info;
  if (root instanceof PDFRef) mark(root);
  if (info instanceof PDFRef) mark(info);
  let removed = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!reached.has(refKey(ref))) {
      doc.context.delete(ref);
      removed += 1;
    }
  }
  return removed;
}

export function stripMetadata(doc: PDFDocument): void {
  doc.catalog.delete(PDFName.of('Metadata'));
  doc.catalog.delete(PDFName.of('PieceInfo'));
  const info = doc.context.trailerInfo.Info;
  if (info instanceof PDFRef) doc.context.delete(info);
  doc.context.trailerInfo.Info = undefined;
}
