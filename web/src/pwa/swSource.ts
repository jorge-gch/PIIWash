/**
 * Generates the standalone, auditable production Service Worker (`dist/sw.js`)
 * with zero third-party runtime dependencies.
 *
 * Dual-cache design:
 * - `piiwash-app-<version>`: precaches core app shell + Rust WASM engine (~1.5 MB).
 *   Old versions are purged automatically on activate.
 * - `piiwash-models-v1`: lazily caches optional `/ort/*` and `/models/*` static files
 *   only if the user enables local ONNX NER, and can be cleared anytime from the UI.
 */
export function buildServiceWorkerSource(cacheVersion: string, precacheUrls: string[]): string {
  const uniqueUrls = Array.from(new Set(precacheUrls)).sort();
  const precacheJson = JSON.stringify(uniqueUrls, null, 2);

  return `/* PIIWash Offline Service Worker (generated at build time — zero external origins) */
const APP_CACHE_PREFIX = 'piiwash-app-';
const APP_CACHE = APP_CACHE_PREFIX + ${JSON.stringify(cacheVersion)};
const MODEL_CACHE = 'piiwash-models-v1';
const PRECACHE_URLS = ${precacheJson};

function classifyRequest(request) {
  if (request.method !== 'GET') return 'ignore';
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return 'ignore';
  if (url.search !== '') return 'ignore';

  const p = url.pathname;
  if (p === '/sw.js') return 'ignore';
  if (p.startsWith('/ort/') || p.startsWith('/models/')) return 'model';
  if (
    p === '/' ||
    p === '/index.html' ||
    p === '/manifest.webmanifest' ||
    p.startsWith('/assets/') ||
    p.startsWith('/icons/')
  ) {
    return 'app';
  }
  return 'ignore';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(APP_CACHE_PREFIX) && key !== APP_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    await cache.put(request, response.clone());
  }
  return response;
}

async function navigateNetworkFirst(request) {
  const cache = await caches.open(APP_CACHE);
  try {
    const response = await fetch(request);
    const contentType = response.headers.get('content-type') || '';
    if (response.ok && response.type === 'basic' && contentType.includes('text/html')) {
      await cache.put('/index.html', response.clone());
    }
    return response;
  } catch {
    const fallback = await cache.match('/index.html');
    if (fallback) return fallback;
    throw new Error('Offline and no cached shell available');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode === 'navigate') {
    const navUrl = new URL(request.url);
    if (
      navUrl.origin === self.location.origin &&
      (navUrl.pathname === '/' || navUrl.pathname === '/index.html')
    ) {
      event.respondWith(navigateNetworkFirst(request));
      return;
    }
  }

  const bucket = classifyRequest(request);
  if (bucket === 'app') {
    event.respondWith(cacheFirst(request, APP_CACHE));
  } else if (bucket === 'model') {
    event.respondWith(cacheFirst(request, MODEL_CACHE));
  }
});
`;
}
