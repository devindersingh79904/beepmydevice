/// <reference types="vitest" />
import {readFileSync} from 'node:fs';
import {fileURLToPath, URL} from 'node:url';

import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';
import type {Plugin} from 'vite';

import {LEGAL_STYLESHEET_PATH, renderLegalPages} from './src/legal/render';

function legalCss(): string {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  return read('./src/styles/tokens.css') + read('./src/legal/legal-page.css');
}

/** Every file the legal pages need, keyed by the path it is served at. */
function legalFiles(): {path: string; fileName: string; source: string; type: string}[] {
  const stylesheet = {
    path: LEGAL_STYLESHEET_PATH,
    fileName: LEGAL_STYLESHEET_PATH.slice(1),
    source: legalCss(),
    type: 'text/css; charset=utf-8',
  };
  const pages = renderLegalPages().map(page => ({
    path: page.path,
    fileName: page.fileName,
    source: page.html,
    type: 'text/html; charset=utf-8',
  }));
  return [stylesheet, ...pages];
}

/**
 * Renders legal/documents.json to privacy.html, terms.html and
 * delete-account.html, plus their legal.css: emitted into the build (nginx
 * serves them at /privacy, /terms, /delete-account) and served at those paths
 * by `vite dev`. Rendered per request in dev, so an edit to the JSON shows on
 * reload.
 */
function legalPages(): Plugin {
  return {
    name: 'beepmydevice-legal-pages',
    generateBundle() {
      for (const file of legalFiles()) {
        this.emitFile({type: 'asset', fileName: file.fileName, source: file.source});
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split(/[?#]/)[0]?.replace(/\.html$/, '');
        const file = legalFiles().find(item => item.path === path);
        if (file === undefined) {
          next();
          return;
        }
        res.setHeader('Content-Type', file.type);
        res.end(file.source);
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
