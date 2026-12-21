// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { productionCspPlugin } from '../../vite.config';
import { PRODUCTION_CSP } from '../security/csp';

describe('Vite productionCspPlugin', () => {
  it('injects the production CSP meta tag at head-prepend before scripts and links', () => {
    const plugin = productionCspPlugin();
    const hook = plugin.transformIndexHtml;
    expect(typeof hook).toBe('function');
    if (typeof hook !== 'function') return;

    const tags = hook.call(
      {} as never,
      '<html><head><script src="/assets/index.js"></script></head><body></body></html>',
      {} as never,
    );
    expect(tags).toEqual([
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: PRODUCTION_CSP,
        },
        injectTo: 'head-prepend',
      },
    ]);
  });
});
