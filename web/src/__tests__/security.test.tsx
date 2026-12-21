import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { PiiWashEngineApi } from '../hooks/usePiiWashEngine';
import { PRODUCTION_CSP } from '../security/csp';

function createSilentMockEngine(): PiiWashEngineApi {
  return {
    init: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: false,
      sessionEntryCount: 0,
    }),
    analyze: vi.fn().mockResolvedValue([]),
    analyzeWithExternal: vi.fn().mockResolvedValue([]),
    applyReviewed: vi.fn().mockResolvedValue({
      text: 'Texto [CORREO_1]',
      stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { CORREO: 1 } },
      warnings: [],
      has_session: true,
      session_entry_count: 1,
    }),
    processFormat: vi.fn().mockResolvedValue({
      text: 'Texto [CORREO_1]',
      stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { CORREO: 1 } },
      warnings: [],
      has_session: true,
      session_entry_count: 1,
    }),
    rehydrate: vi.fn().mockResolvedValue({
      text: 'Texto ana@example.com',
      replaced_count: 1,
      unknown_tokens: [],
      unused_session_tokens: [],
    }),
    exportEncryptedSession: vi.fn().mockResolvedValue('{}'),
    importEncryptedSession: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: true,
      sessionEntryCount: 1,
    }),
    clearSession: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: false,
      sessionEntryCount: 0,
    }),
    parseRulePack: vi.fn().mockResolvedValue({
      format: 'piiwash-rules-v1',
      name: 'Test',
      description: null,
      pack_rule_count: 0,
      config: {
        email: true,
        phone: true,
        document_id: true,
        credit_card: true,
        ip_address: true,
        token_locale: 'es',
        custom_rules: [],
      },
    }),
    exportRulePack: vi.fn().mockResolvedValue('{}'),
    dispose: vi.fn(),
  };
}

describe('Web security and privacy guarantees', () => {
  it('enforces a strict zero-external-origin Content Security Policy for production builds', () => {
    expect(PRODUCTION_CSP).toContain("default-src 'self'");
    expect(PRODUCTION_CSP).toContain("connect-src 'self'");
    expect(PRODUCTION_CSP).toContain("manifest-src 'self'");
    expect(PRODUCTION_CSP).toContain("worker-src 'self'");
    expect(PRODUCTION_CSP).toContain("style-src 'self'");
    expect(PRODUCTION_CSP).toContain("frame-src 'none'");
    expect(PRODUCTION_CSP).toContain("object-src 'none'");
    expect(PRODUCTION_CSP).toContain("script-src 'self' 'wasm-unsafe-eval'");

    // Must never allow wildcards, remote protocols, or unsafe JS/CSS eval/inline.
    expect(PRODUCTION_CSP).not.toContain('http:');
    expect(PRODUCTION_CSP).not.toContain('https:');
    expect(PRODUCTION_CSP).not.toContain('*');
    expect(PRODUCTION_CSP).not.toContain("'unsafe-inline'");
    expect(PRODUCTION_CSP).not.toContain("'unsafe-eval'");
  });

  it('performs zero fetch calls and writes nothing to browser storage during full UI flow', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected network request detected!');
    });
    const localSetSpy = vi.spyOn(Storage.prototype, 'setItem');

    const engine = createSilentMockEngine();
    render(<App engineClient={engine} initialLocale="es" />);

    await waitFor(() => expect(engine.init).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText(/Contenido original a anonimizar/i), {
      target: { value: 'Texto ana@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Seudonimizar texto/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Texto anonimizado/i)).toHaveTextContent('Texto [CORREO_1]');
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localSetSpy).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');

    fetchSpy.mockRestore();
    localSetSpy.mockRestore();
  });
});
