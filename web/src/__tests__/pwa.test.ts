import { describe, expect, it } from 'vitest';
import {
  APP_CACHE_PREFIX,
  MODEL_CACHE_NAME,
  classifyCacheTarget,
} from '../pwa/cachePolicy';
import { buildServiceWorkerSource } from '../pwa/swSource';

const ORIGIN = 'https://piiwash.local';

describe('PWA offline cache policy & Service Worker generator', () => {
  it('routes allowlisted same-origin static assets cleanly and rejects everything else', () => {
    // Core app shell & bundled assets -> 'app'
    expect(classifyCacheTarget(new URL(`${ORIGIN}/`), 'GET', ORIGIN)).toBe('app');
    expect(classifyCacheTarget(new URL(`${ORIGIN}/index.html`), 'GET', ORIGIN)).toBe('app');
    expect(classifyCacheTarget(new URL(`${ORIGIN}/manifest.webmanifest`), 'GET', ORIGIN)).toBe(
      'app',
    );
    expect(
      classifyCacheTarget(new URL(`${ORIGIN}/assets/piiwash_wasm_bg-123.wasm`), 'GET', ORIGIN),
    ).toBe('app');
    expect(classifyCacheTarget(new URL(`${ORIGIN}/icons/icon-192.png`), 'GET', ORIGIN)).toBe('app');

    // Optional local ONNX runtime & NER weights -> 'model'
    expect(
      classifyCacheTarget(new URL(`${ORIGIN}/ort/ort-wasm-simd-threaded.wasm`), 'GET', ORIGIN),
    ).toBe('model');
    expect(
      classifyCacheTarget(new URL(`${ORIGIN}/models/ner/model_quantized.onnx`), 'GET', ORIGIN),
    ).toBe('model');

    // Security rejections -> 'ignore'
    expect(classifyCacheTarget(new URL(`${ORIGIN}/sw.js`), 'GET', ORIGIN)).toBe('ignore');
    expect(classifyCacheTarget(new URL(`${ORIGIN}/assets/index.js`), 'POST', ORIGIN)).toBe(
      'ignore',
    );
    expect(classifyCacheTarget(new URL(`${ORIGIN}/assets/index.js?token=123`), 'GET', ORIGIN)).toBe(
      'ignore',
    );
    expect(
      classifyCacheTarget(new URL('https://cdn.example.com/assets/index.js'), 'GET', ORIGIN),
    ).toBe('ignore');
    expect(classifyCacheTarget(new URL(`${ORIGIN}/api/upload`), 'GET', ORIGIN)).toBe('ignore');
  });

  it('generates a versioned dual-cache Service Worker with zero external origins', () => {
    const sw = buildServiceWorkerSource('abc123def456', [
      '/',
      '/index.html',
      '/assets/index-1.js',
      '/assets/piiwash_wasm_bg-1.wasm',
    ]);

    expect(sw).toContain(`const APP_CACHE_PREFIX = '${APP_CACHE_PREFIX}';`);
    expect(sw).toContain(`const MODEL_CACHE = '${MODEL_CACHE_NAME}';`);
    expect(sw).toContain('"abc123def456"');
    expect(sw).toContain('/assets/piiwash_wasm_bg-1.wasm');
    expect(sw).toContain("event.data.type === 'SKIP_WAITING'");
    expect(sw).toContain("response.type === 'basic'");
    expect(sw).not.toContain('http://');
    expect(sw).not.toContain('https://');
  });
});
