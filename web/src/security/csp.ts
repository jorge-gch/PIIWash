/**
 * Strict Content Security Policy injected into production builds (`web/dist/index.html`).
 *
 * Guarantees at the browser enforcement layer that PIIWash cannot transmit data to
 * external servers, load third-party scripts/fonts, or execute arbitrary eval().
 * `'wasm-unsafe-eval'` is required by browsers to compile local WebAssembly modules.
 */
export const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
