/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { resolve, join, extname, normalize } from 'node:path';
import { cpSync, existsSync, createReadStream, statSync } from 'node:fs';

const MIME: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
};

/** Serve assets/optimised at ./models in dev and copy it into the static build. */
function models(): Plugin {
  const src = resolve(import.meta.dirname, 'assets/optimised');
  return {
    name: 'sentinel-models',
    configureServer(server) {
      server.middlewares.use('/models', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
        const file = normalize(join(src, rel));
        if (!file.startsWith(src) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    writeBundle(opts) {
      if (existsSync(src) && opts.dir) cpSync(src, join(opts.dir, 'models'), { recursive: true });
    },
  };
}

// Relative base so the built folder runs from any static host or sub-path, offline.
export default defineConfig({
  base: './',
  plugins: [preact(), models()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        phone: resolve(import.meta.dirname, 'phone.html'),
        landing: resolve(import.meta.dirname, 'landing/index.html'),
      },
    },
  },
  server: { port: 5173, host: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
});
