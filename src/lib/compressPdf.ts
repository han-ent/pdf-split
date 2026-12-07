import { PDFDocument } from 'pdf-lib';
import { dedupeImages, downsampleImages, dropUnreferenced, stripMetadata } from './pdfImages';
import { compactText, pageTexts } from './pdfText';

export interface CompressOptions {
  stripMetadata: boolean;
  /** When null, raster images are not resampled. */
  imageDpi: number | null;
  jpegQuality: number;
}

export interface CompressResult {
  bytes: Uint8Array;
  keptOriginal: boolean;
  imagesChanged: number;
  imagesFailed: number;
  duplicatesMerged: number;
  unusedRemoved: number;
}

export function pickSmaller(
  original: Uint8Array,
  candidate: Uint8Array,
  safe: boolean,
): { bytes: Uint8Array; keptOriginal: boolean } {
  if (safe && candidate.byteLength < original.byteLength) return { bytes: candidate, keptOriginal: false };
  return { bytes: original, keptOriginal: true };
}

async function sameDocument(original: Uint8Array, candidate: Uint8Array, pageCount: number): Promise<boolean> {
  const opened = await PDFDocument.load(candidate.slice(), { updateMetadata: false });
  if (opened.getPageCount() !== pageCount) return false;
  const before = await pageTexts(original);
  const after = await pageTexts(candidate);
  if (before.length !== after.length) return false;
  return before.every((text, index) => compactText(text) === compactText(after[index] ?? ''));
}

/**
 * Shrink a PDF without dropping pages or text.
 * Object streams, unused objects, and duplicate images run first.
 * Image DPI is optional. If the result is not both smaller and still readable, the original bytes are returned.
 */
export async function compressPdf(bytes: Uint8Array, options: CompressOptions): Promise<CompressResult> {
  const original = Uint8Array.from(bytes);
  const doc = await PDFDocument.load(original.slice(), { updateMetadata: false });
  const pageCount = doc.getPageCount();
  if (pageCount < 1) throw new Error('empty');
  if (options.stripMetadata) stripMetadata(doc);
  const duplicatesMerged = await dedupeImages(doc);
  const images =
    options.imageDpi && options.imageDpi > 0
      ? await downsampleImages(doc, options.imageDpi, options.jpegQuality)
      : { changed: 0, failed: 0 };
  const unusedRemoved = dropUnreferenced(doc);
  const candidate = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  let safe = false;
  try {
    safe = await sameDocument(original, candidate, pageCount);
  } catch {
    safe = false;
  }
  const picked = pickSmaller(original, candidate, safe);
  if (picked.keptOriginal) {
    return {
      bytes: original,
      keptOriginal: true,
      imagesChanged: 0,
      imagesFailed: images.failed,
      duplicatesMerged: 0,
      unusedRemoved: 0,
    };
  }
  return {
    bytes: picked.bytes,
    keptOriginal: false,
    imagesChanged: images.changed,
    imagesFailed: images.failed,
    duplicatesMerged,
    unusedRemoved,
  };
}
