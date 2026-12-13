/**
 * Pure cache routing policy and Cache API utilities for the PIIWash offline PWA.
 *
 * Security invariants:
 * - Only same-origin `GET` requests without query strings on explicitly allowlisted
 *   static paths are ever cached.
 * - User text, files, and session maps are never sent over HTTP and never enter Cache Storage.
 * - Heavy optional model/runtime weights (`/ort/*`, `/models/*`) live in a separate
 *   user-clearable cache (`piiwash-models-v1`) so app updates do not re-download models.
 */

export const APP_CACHE_PREFIX = 'piiwash-app-';
export const MODEL_CACHE_NAME = 'piiwash-models-v1';

export type CacheBucket = 'app' | 'model' | 'ignore';

export function classifyCacheTarget(url: URL, method: string, selfOrigin: string): CacheBucket {
  if (method.toUpperCase() !== 'GET') {
    return 'ignore';
  }
  if (url.origin !== selfOrigin) {
    return 'ignore';
  }
  if (url.search !== '') {
    return 'ignore';
  }

  const p = url.pathname;
  if (p === '/sw.js') {
    return 'ignore';
  }

  if (p.startsWith('/ort/') || p.startsWith('/models/')) {
    return 'model';
  }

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

export async function countCachedModelEntries(): Promise<number> {
  if (typeof caches === 'undefined') {
    return 0;
  }
  try {
    const exists = await caches.has(MODEL_CACHE_NAME);
    if (!exists) return 0;
    const cache = await caches.open(MODEL_CACHE_NAME);
    const keys = await cache.keys();
    return keys.length;
  } catch {
    return 0;
  }
}

export async function clearCachedModels(): Promise<boolean> {
  if (typeof caches === 'undefined') {
    return false;
  }
  try {
    return await caches.delete(MODEL_CACHE_NAME);
  } catch {
    return false;
  }
}
