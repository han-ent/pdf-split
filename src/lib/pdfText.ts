import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

interface TextItem {
  str?: string;
}

interface TextPage {
  getTextContent(): Promise<{ items: TextItem[] }>;
  cleanup(): void;
}

interface TextDoc {
  numPages: number;
  getPage(n: number): Promise<TextPage>;
  destroy(): Promise<void>;
}

const pdfjsApi = pdfjs as unknown as {
  getDocument(src: Record<string, unknown>): { promise: Promise<TextDoc> };
};

/** Extract each page's text with pdf.js. Used to prove pages and words survived. */
export async function pageTexts(data: Uint8Array): Promise<string[]> {
  const task = pdfjsApi.getDocument({
    data: data.slice(),
    isEvalSupported: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    useSystemFonts: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const texts: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const parts: string[] = [];
      for (const item of content.items) {
        if (item && typeof item.str === 'string') parts.push(item.str);
      }
      texts.push(parts.join(''));
      page.cleanup();
    }
    return texts;
  } finally {
    await doc.destroy();
  }
}

export function compactText(value: string): string {
  return value.replace(/\s+/g, '');
}
