/// <reference types="vitest" />
import {readFileSync} from 'node:fs';
import {fileURLToPath, URL} from 'node:url';

import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';
import type {Plugin} from 'vite';

import {renderLegalPages} from './src/legal/render';

function legalCss(): string {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  return read('./src/styles/tokens.css') + read('./src/legal/legal-page.css');
}

/**
 * Renders legal/documents.json to privacy.html, terms.html and
 * delete-account.html: emitted into the build (nginx serves them at /privacy,
 * /terms, /delete-account) and served at those paths by `vite dev`. Rendered
 * per request in dev, so an edit to the JSON shows on reload.
 */
function legalPages(): Plugin {
  return {
    name: 'beepmydevice-legal-pages',
    generateBundle() {
      for (const page of renderLegalPages(legalCss())) {
        this.emitFile({type: 'asset', fileName: page.fileName, source: page.html});
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split(/[?#]/)[0]?.replace(/\.html$/, '');
        const page = renderLegalPages(legalCss()).find(item => item.path === path);
        if (page === undefined) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(page.html);
      });
    },
  };
}

/** `/api` and `/ws` are proxied so the browser sees one origin; nginx does this in production. */
export default defineConfig({
  plugins: [react(), legalPages()],
  resolve: {
    alias: {'@': fileURLToPath(new URL('./src', import.meta.url))},
  },
  server: {
    port: 3000,
    proxy: {
      // The backend has no /api/v1 prefix; it only keeps API paths apart from
      // client routes like /devices, so it is stripped (nginx does the same).
      '/api/v1': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/api\/v1/, ''),
      },
      '/ws': {target: 'ws://127.0.0.1:8000', ws: true},
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    coverage: {reporter: ['text', 'lcov'], include: ['src/**/*.{ts,tsx}']},
  },
});
