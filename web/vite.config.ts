/// <reference types="vitest" />
import {fileURLToPath, URL} from 'node:url';

import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

/** `/api` and `/ws` are proxied so the browser sees one origin; nginx does this in production. */
export default defineConfig({
  plugins: [react()],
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
