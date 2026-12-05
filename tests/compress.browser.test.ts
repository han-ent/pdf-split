import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { chromium } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { describe, expect, it } from 'vitest';

function noisyJpeg(width: number, height: number, quality: number, seed: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  let state = seed;
  for (let index = 0; index < width * height; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    pixels.data[index * 4] = state & 255;
    pixels.data[index * 4 + 1] = (state >>> 8) & 255;
    pixels.data[index * 4 + 2] = (state >>> 16) & 255;
    pixels.data[index * 4 + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toBuffer('image/jpeg', quality);
}

async function heavyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const images = [noisyJpeg(3600, 4800, 92, 11), noisyJpeg(3600, 4800, 92, 97)];
  for (const jpeg of images) {
    const page = doc.addPage([612, 792]);
    page.drawText('Caption stays visible', { x: 48, y: 740, size: 16 });
    const image = await doc.embedJpg(jpeg);
    page.drawImage(image, { x: 36, y: 24, width: 540, height: 700 });
  }
  return doc.save();
}

function chromePath(): string | undefined {
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((path) => existsSync(path));
}

describe('compress in a browser', () => {
  it('shrinks a large image-heavy PDF at 150 DPI', async () => {
    const bytes = await heavyPdf();
    expect(bytes.byteLength).toBeGreaterThan(26_000_000);
    const fixture = 'public/fixture-heavy.pdf';
    writeFileSync(fixture, bytes);
    let server: ViteDevServer | null = null;
    let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
    try {
      server = await createServer({
        server: { host: '127.0.0.1', port: 5199, strictPort: false },
        logLevel: 'error',
      });
      await server.listen();
      const origin = server.resolvedUrls?.local[0];
      if (!origin) throw new Error('dev server');
      browser = await chromium.launch({
        executablePath: chromePath(),
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      const page = await browser.newPage();
      page.setDefaultTimeout(120_000);
      await page.goto(new URL('/tests/browser/compress.html', origin).href, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.documentElement.dataset.done === '1');
      const result = await page.evaluate(() => ({
        error: document.documentElement.dataset.error ?? '',
        length: Number(document.documentElement.dataset.length ?? '0'),
        before: Number(document.documentElement.dataset.before ?? '0'),
        kept: document.documentElement.dataset.kept === '1',
        changed: Number(document.documentElement.dataset.changed ?? '0'),
        failed: Number(document.documentElement.dataset.failed ?? '0'),
      }));
      expect(result.error, JSON.stringify(result)).toBe('');
      expect(result.before, JSON.stringify(result)).toBeGreaterThan(26_000_000);
      expect(result.failed, JSON.stringify(result)).toBe(0);
      expect(result.changed, JSON.stringify(result)).toBeGreaterThan(0);
      expect(result.kept).toBe(false);
      expect(result.length).toBeLessThan(result.before * 0.5);
    } finally {
      await browser?.close();
      await server?.close();
      if (existsSync(fixture)) unlinkSync(fixture);
    }
  }, 180_000);
});