import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { buildServiceWorkerSource } from './src/pwa/swSource';
import { PRODUCTION_CSP } from './src/security/csp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function productionCspPlugin(): Plugin {
  return {
    name: 'piiwash-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const metaTag = `    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`;
      return html.replace('</head>', `${metaTag}\n  </head>`);
    },
  };
}

/**
 * Copies the CPU WASM runtime files of `onnxruntime-web` into `public/ort/` so local
 * NER inference loads strictly from `'self'` (zero CDN requests, strict CSP compliant).
 */
function copyOrtWasmPlugin(): Plugin {
  const copyRuntimeFiles = () => {
    const srcDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
    const destDir = path.resolve(__dirname, 'public/ort');
    const files = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(destDir, { recursive: true });

    for (const file of files) {
      const src = path.join(srcDir, file);
      const dest = path.join(destDir, file);
      if (fs.existsSync(src)) {
        const srcStat = fs.statSync(src);
        const needsCopy = !fs.existsSync(dest) || fs.statSync(dest).size !== srcStat.size;
        if (needsCopy) {
          fs.copyFileSync(src, dest);
        }
      }
    }
  };

  return {
    name: 'piiwash-copy-ort-wasm',
    buildStart() {
      copyRuntimeFiles();
    },
    configureServer() {
      copyRuntimeFiles();
    },
  };
}

/**
 * Emits `dist/sw.js` with a deterministic build hash and exact precache manifest of core
 * app assets (excluding heavy opt-in ONNX/NER weights, which are cached lazily on demand).
 */
function pwaServiceWorkerPlugin(): Plugin {
  return {
    name: 'piiwash-pwa-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const precache = new Set<string>([
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/icons/icon.svg',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
      ]);

      for (const fileName of Object.keys(bundle)) {
        // Skip optional heavy ORT runtime wasm (15 MB) so initial PWA install stays lightweight (~1.5 MB).
        if (fileName.includes('ort-wasm-') || fileName === 'sw.js') {
          continue;
        }
        precache.add(`/${fileName.replace(/^\/+/, '')}`);
      }

      const sorted = Array.from(precache).sort();
      const versionHash = crypto
        .createHash('sha256')
        .update(sorted.join('\n'))
        .digest('hex')
        .slice(0, 12);

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: buildServiceWorkerSource(versionHash, sorted),
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    copyOrtWasmPlugin(),
    productionCspPlugin(),
    pwaServiceWorkerPlugin(),
  ],
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
