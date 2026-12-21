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
    expect(sw).toContain("contentType.includes('text/html')");
    expect(sw).toContain("navUrl.pathname === '/' || navUrl.pathname === '/index.html'");
    expect(sw).not.toContain('http://');
    expect(sw).not.toContain('https://');
  });

  it('guards navigateNetworkFirst against poisoning /index.html with non-HTML responses', async () => {
    const sw = buildServiceWorkerSource('abc123def456', ['/', '/index.html']);
    const listeners = new Map<string, (event: unknown) => void>();
    const putCalls: Array<{ key: unknown; body: string }> = [];
    const mockCache = {
      put: async (key: unknown, response: Response) => {
        putCalls.push({ key, body: await response.text() });
      },
      match: async () => undefined,
      addAll: async () => undefined,
    };

    const selfMock = {
      location: { origin: ORIGIN },
      addEventListener: (name: string, fn: (event: unknown) => void) => {
        listeners.set(name, fn);
      },
      skipWaiting: () => undefined,
      clients: { claim: () => Promise.resolve() },
    };

    const cachesMock = {
      open: async () => mockCache,
      keys: async () => [],
      delete: async () => true,
    };

    const fetchMock = async (req: Request) => {
      const url = new URL(req.url);
      if (url.pathname === '/manifest.webmanifest') {
        return {
          ok: true,
          type: 'basic',
          headers: new Headers({ 'content-type': 'application/manifest+json' }),
          clone: () => new Response('{"name":"PIIWash"}'),
          text: async () => '{"name":"PIIWash"}',
        };
      }
      return {
        ok: true,
        type: 'basic',
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        clone: () => new Response('<html>ok</html>'),
        text: async () => '<html>ok</html>',
      };
    };

    // Execute generated SW script in an isolated function scope.
    const runner = new Function('self', 'caches', 'fetch', sw);
    runner(selfMock, cachesMock, fetchMock);

    const fetchListener = listeners.get('fetch');
    expect(fetchListener).toBeDefined();

    // Non-HTML navigation to /manifest.webmanifest must NOT overwrite /index.html in APP_CACHE.
    let manifestResponse: Promise<Response> | undefined;
    fetchListener?.({
      request: { mode: 'navigate', method: 'GET', url: `${ORIGIN}/manifest.webmanifest` },
      respondWith: (p: Promise<Response>) => {
        manifestResponse = p;
      },
    });
    await manifestResponse;
    expect(putCalls.filter((c) => c.key === '/index.html')).toHaveLength(0);

    // Non-allowlisted navigation must NOT be intercepted at all.
    let apiResponded = false;
    fetchListener?.({
      request: { mode: 'navigate', method: 'GET', url: `${ORIGIN}/api/upload` },
      respondWith: () => {
        apiResponded = true;
      },
    });
    expect(apiResponded).toBe(false);

    // Same-origin root HTML navigation IS handled and cached into /index.html.
    let pendingResponse: Promise<Response> | undefined;
    fetchListener?.({
      request: { mode: 'navigate', method: 'GET', url: `${ORIGIN}/` },
      respondWith: (p: Promise<Response>) => {
        pendingResponse = p;
      },
    });
    await pendingResponse;
    expect(putCalls.filter((c) => c.key === '/index.html')).toHaveLength(1);
  });
});
