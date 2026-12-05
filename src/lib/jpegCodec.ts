export interface DecodedRaster {
  rgba: Uint8Array;
  width: number;
  height: number;
}

function exactBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes;
  return bytes.slice();
}

/** Some producers leave padding before the JPEG start marker. */
export function jpegPayload(bytes: Uint8Array): Uint8Array {
  const exact = exactBytes(bytes);
  if (exact.length >= 2 && exact[0] === 0xff && exact[1] === 0xd8) return exact;
  const limit = Math.min(exact.length - 1, 64);
  for (let index = 0; index < limit; index += 1) {
    if (exact[index] === 0xff && exact[index + 1] === 0xd8) return exact.slice(index);
  }
  return exact;
}

async function encodeWithCanvas(
  canvas: {
    getContext(kind: '2d'): {
      putImageData(data: ImageData, x: number, y: number): void;
      drawImage(image: CanvasImageSource, x: number, y: number): void;
      getImageData(x: number, y: number, w: number, h: number): ImageData;
    } | null;
    convertToBlob?(options: { type: string; quality?: number }): Promise<Blob>;
    toBlob?(callback: (blob: Blob | null) => void, type: string, quality: number): void;
  },
  rgba: Uint8Array,
  width: number,
  height: number,
  quality: number,
): Promise<Uint8Array> {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const copy = new Uint8ClampedArray(rgba);
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
  const q = Math.max(0.4, Math.min(0.95, quality / 100));
  if (canvas.convertToBlob) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (!canvas.toBlob) throw new Error('jpeg-encode');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob!((value) => (value ? resolve(value) : reject(new Error('jpeg-encode'))), 'image/jpeg', q);
  });
  return new Uint8Array(await blob.arrayBuffer());
}

async function decodeWithCanvas(
  canvas: {
    width: number;
    height: number;
    getContext(kind: '2d'): {
      drawImage(image: CanvasImageSource, x: number, y: number): void;
      getImageData(x: number, y: number, w: number, h: number): ImageData;
    } | null;
  },
  image: CanvasImageSource & { width: number; height: number },
): Promise<DecodedRaster> {
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height);
  return { rgba: new Uint8Array(data.data), width: image.width, height: image.height };
}

async function browserDecode(bytes: Uint8Array): Promise<DecodedRaster> {
  const payload = jpegPayload(bytes);
  const copy = new ArrayBuffer(payload.byteLength);
  new Uint8Array(copy).set(payload);
  const blob = new Blob([copy], { type: 'image/jpeg' });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(bitmap.width, bitmap.height)
        : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    return await decodeWithCanvas(canvas, bitmap);
  } finally {
    bitmap.close();
  }
}

async function browserEncode(rgba: Uint8Array, width: number, height: number, quality: number): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return encodeWithCanvas(canvas, rgba, width, height, quality);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return encodeWithCanvas(canvas, rgba, width, height, quality);
}

interface NodeCanvas {
  createCanvas(width: number, height: number): {
    width: number;
    height: number;
    getContext(kind: '2d'): {
      drawImage(image: unknown, x: number, y: number): void;
      createImageData(width: number, height: number): { data: Uint8ClampedArray };
      putImageData(data: { data: Uint8ClampedArray }, x: number, y: number): void;
      getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
    };
    toBuffer(type: 'image/jpeg', quality?: number): Uint8Array;
  };
  loadImage(src: Uint8Array): Promise<{ width: number; height: number }>;
}

async function nodeCanvas(): Promise<NodeCanvas> {
  const spec = '@napi-rs/canvas';
  return (await import(/* @vite-ignore */ spec)) as NodeCanvas;
}

async function nodeDecode(bytes: Uint8Array): Promise<DecodedRaster> {
  const { createCanvas, loadImage } = await nodeCanvas();
  const image = await loadImage(jpegPayload(bytes));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height);
  return { rgba: new Uint8Array(data.data), width: image.width, height: image.height };
}

async function nodeEncode(rgba: Uint8Array, width: number, height: number, quality: number): Promise<Uint8Array> {
  const { createCanvas } = await nodeCanvas();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  image.data.set(rgba);
  ctx.putImageData(image, 0, 0);
  return new Uint8Array(canvas.toBuffer('image/jpeg', Math.max(40, Math.min(95, Math.round(quality)))));
}

function canUseBrowserCanvas(): boolean {
  return typeof OffscreenCanvas !== 'undefined' || (typeof document !== 'undefined' && typeof document.createElement === 'function');
}

export async function decodeJpeg(bytes: Uint8Array): Promise<DecodedRaster> {
  if (canUseBrowserCanvas()) return browserDecode(bytes);
  return nodeDecode(bytes);
}

export async function encodeJpeg(rgba: Uint8Array, width: number, height: number, quality: number): Promise<Uint8Array> {
  const jpeg = canUseBrowserCanvas()
    ? await browserEncode(rgba, width, height, quality)
    : await nodeEncode(rgba, width, height, quality);
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('jpeg-encode');
  return jpeg;
}
