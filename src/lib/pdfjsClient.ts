/**
 * pdf.js is loaded the first time an outline is read or the bookmark tab opens.
 * One module instance means one worker URL.
 */

interface PdfjsApi {
  getDocument(src: Record<string, unknown>): { promise: Promise<PdfjsDoc> };
  GlobalWorkerOptions: { workerSrc: string };
}

export interface PdfjsOutlineItem {
  title?: string;
  dest?: unknown;
  items?: PdfjsOutlineItem[];
}

export interface PdfjsPage {
  getViewport(params: { scale: number }): { width: number; height: number };
  render(params: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): {
    promise: Promise<void>;
  };
}

export interface PdfjsDoc {
  numPages: number;
  getOutline(): Promise<PdfjsOutlineItem[] | null>;
  getDestination(dest: string): Promise<unknown>;
  getPageIndex(ref: unknown): Promise<number>;
  getPage(pageNumber: number): Promise<PdfjsPage>;
  destroy(): Promise<void>;
}

let workerSrc = '';
let pending: Promise<PdfjsApi> | null = null;

export function setPdfWorkerSrc(url: string): void {
  workerSrc = url;
  void pending?.then((api) => {
    api.GlobalWorkerOptions.workerSrc = url;
  });
}

export function loadPdfjs(): Promise<PdfjsApi> {
  if (!pending) {
    pending = import('pdfjs-dist/legacy/build/pdf.mjs').then((mod) => {
      const api = mod as unknown as PdfjsApi;
      if (workerSrc) api.GlobalWorkerOptions.workerSrc = workerSrc;
      return api;
    });
  }
  return pending;
}
