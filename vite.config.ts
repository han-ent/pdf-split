import { cpSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** pdf.js fetches these only while painting a page, not on first load. */
function copyPdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    configResolved(config) {
      const from = path.resolve(config.root, 'node_modules/pdfjs-dist');
      const pub = path.resolve(config.root, 'public');
      cpSync(path.join(from, 'standard_fonts'), path.join(pub, 'standard_fonts'), { recursive: true });
      cpSync(path.join(from, 'cmaps'), path.join(pub, 'cmaps'), { recursive: true });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [copyPdfjsAssets()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
  },
});
