import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfjsReadOptions } from './pdfjsEnv';

/** Burned-in redaction is rasterized at least this sharp. */
export const REDACT_DPI = 300;

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RasterRequest {
  pdfBytes: Uint8Array;
  pageIndex: number;
  dpi: number;
  rects: readonly PdfRect[];
}

export interface RasterResult {
  jpeg: Uint8Array;
  widthPt: number;
  heightPt: number;
}

interface Viewport {
  width: number;
  height: number;
  convertToViewportRectangle(rect: number[]): number[];
}

interface RenderTask {
  promise: Promise<void>;
}

interface CanvasEntry {
  canvas: {
    toBlob?: (cb: (blob: Blob | null) => void, type: string, quality: number) => void;
    toBuffer?: (type: string, quality?: number) => Uint8Array;
  };
  context: CanvasRenderingContext2D;
}

interface CanvasFactory {
  create(width: number, height: number): CanvasEntry;
  destroy(entry: CanvasEntry): void;
}

interface RasterDoc {
  canvasFactory: CanvasFactory;
  getPage(n: number): Promise<{
    getViewport(params: { scale: number }): Viewport;
    render(params: { canvasContext: CanvasRenderingContext2D; viewport: Viewport }): RenderTask;
    cleanup(): void;
  }>;
  destroy(): Promise<void>;
}

const pdfjsApi = pdfjs as unknown as {
  getDocument(src: Record<string, unknown>): { promise: Promise<RasterDoc> };
};

async function canvasJpeg(canvas: CanvasEntry['canvas']): Promise<Uint8Array> {
  if (typeof canvas.toBuffer === 'function') {
    return new Uint8Array(canvas.toBuffer('image/jpeg', 85));
  }
  if (typeof canvas.toBlob !== 'function') throw new Error('jpeg');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob!((value) => (value ? resolve(value) : reject(new Error('jpeg'))), 'image/jpeg', 0.85);
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Render one page and paint the given boxes onto it.
 * The caller replaces that page with the JPEG so the covered content is gone.
 */
export async function rasterizePage(request: RasterRequest): Promise<RasterResult> {
  const dpi = Math.max(REDACT_DPI, request.dpi);
  const task = pdfjsApi.getDocument(pdfjsReadOptions(request.pdfBytes));
  const doc = await task.promise;
  try {
    const page = await doc.getPage(request.pageIndex + 1);
    const viewport = page.getViewport({ scale: dpi / 72 });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    const entry = doc.canvasFactory.create(width, height);
    try {
      await page.render({ canvasContext: entry.context, viewport }).promise;
      entry.context.fillStyle = '#000000';
      for (const rect of request.rects) {
        const [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
          rect.x,
          rect.y,
          rect.x + rect.width,
          rect.y + rect.height,
        ]);
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        entry.context.fillRect(left, top, Math.abs(x2 - x1), Math.abs(y2 - y1));
      }
      const jpeg = await canvasJpeg(entry.canvas);
      const visual = page.getViewport({ scale: 1 });
      return { jpeg, widthPt: visual.width, heightPt: visual.height };
    } finally {
      page.cleanup();
      doc.canvasFactory.destroy(entry);
    }
  } finally {
    await doc.destroy();
  }
}
