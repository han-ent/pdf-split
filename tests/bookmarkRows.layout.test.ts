import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { createServer, type ViteDevServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { writeOutline } from '../src/lib/outlineWrite';
import type { OutlineNode } from '../src/lib/types';

const chrome = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((path): path is string => !!path && existsSync(path));

const require = createRequire(import.meta.url);
function loadPuppeteer(): { launch: (options: Record<string, unknown>) => Promise<Browser> } | null {
  try {
    return require('puppeteer-core') as { launch: (options: Record<string, unknown>) => Promise<Browser> };
  } catch {
    return null;
  }
}

interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

interface Page {
  setViewport(options: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  goto(url: string, options: { waitUntil: 'load' | 'domcontentloaded' | 'networkidle0' }): Promise<unknown>;
  click(selector: string): Promise<void>;
  waitForFunction(fn: () => boolean, options?: { timeout?: number }): Promise<unknown>;
  waitForSelector(selector: string): Promise<{ uploadFile(path: string): Promise<void> }>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
}

const root = fileURLToPath(new URL('..', import.meta.url));

async function samplePdf(): Promise<string> {
  const doc = await PDFDocument.create();
  const outline: OutlineNode[] = [];
  for (let index = 0; index < 13; index += 1) {
    doc.addPage([595, 842]);
    outline.push({ title: `단원 ${index + 1}`, page: index + 1, children: [] });
  }
  await writeOutline(doc, outline);
  const dir = await mkdtemp(join(tmpdir(), 'pdf-split-rows-'));
  const path = join(dir, 'thirteen.pdf');
  await writeFile(path, await doc.save());
  return path;
}

async function hitButtons(page: Page): Promise<{ missed: number; total: number; short: number }> {
  return page.evaluate(async () => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.bm-list .bm-actions .btn')];
    let missed = 0;
    let short = 0;
    for (const button of buttons) {
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      const row = button.closest('.bm-item');
      if (row && row.getBoundingClientRect().height < 40) short += 1;
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (hit !== button && !(hit && button.contains(hit))) missed += 1;
    }
    return { missed, total: buttons.length, short };
  });
}

describe('bookmark row hit targets', () => {
  const puppeteer = loadPuppeteer();
  const run = chrome && puppeteer ? it : it.skip;

  run(
    'keeps every action button clickable with 13 bookmarks',
    async () => {
      const pdf = await samplePdf();
      const server: ViteDevServer = await createServer({
        root,
        server: { host: '127.0.0.1', port: 0, strictPort: false },
        logLevel: 'silent',
      });
      await server.listen();
      const address = server.httpServer?.address();
      const port = address && typeof address === 'object' ? address.port : 5173;
      const browser = await puppeteer!.launch({
        executablePath: chrome,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        const page = await browser.newPage();
        for (const [width, height] of [
          [1280, 800],
          [390, 844],
        ] as const) {
          await page.setViewport({ width, height, deviceScaleFactor: 1 });
          await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
          await page.click('[data-tab="bookmark"]');
          await page.waitForFunction(() => (document.body.textContent ?? '').includes('북마크를 달'), { timeout: 15000 });
          const input = await page.waitForSelector('#bookmark-pane input[type=file]');
          await input.uploadFile(pdf);
          await page.waitForFunction(() => document.querySelectorAll('.bm-item').length >= 13, { timeout: 20000 });
          if (width === 1280) {
            const fit = await page.evaluate(() => ({
              scroll: document.documentElement.scrollHeight,
              client: document.documentElement.clientHeight,
              title: Math.round(document.querySelector('.bm-title')?.getBoundingClientRect().width ?? 0),
              listScrolls:
                (document.querySelector('.bm-list')?.scrollHeight ?? 0) >
                (document.querySelector('.bm-list')?.clientHeight ?? 0) + 8,
            }));
            expect(fit.scroll).toBeLessThanOrEqual(fit.client + 1);
            expect(fit.title).toBeGreaterThanOrEqual(192);
            expect(fit.listScrolls).toBe(true);
          }
          const hits = await hitButtons(page);
          expect(hits.total).toBeGreaterThanOrEqual(13 * 6);
          expect(hits.short).toBe(0);
          expect(hits.missed).toBe(0);
        }
      } finally {
        await browser.close();
        await server.close();
      }
    },
    90000,
  );
});
