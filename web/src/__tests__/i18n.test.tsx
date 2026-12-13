import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { PiiWashEngineApi } from '../hooks/usePiiWashEngine';
import { detectInitialLocale } from '../i18n/translations';
import type { WasmDetection } from '../types/piiwash';

function createMockEngine(): PiiWashEngineApi {
  return {
    init: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: false,
      sessionEntryCount: 0,
    }),
    analyze: vi.fn().mockResolvedValue([]),
    analyzeWithExternal: vi.fn().mockResolvedValue([]),
    applyReviewed: vi.fn().mockResolvedValue({
      text: 'Email [EMAIL_1]',
      stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { EMAIL: 1 } },
      warnings: [],
      has_session: true,
      session_entry_count: 1,
    }),
    processFormat: vi.fn().mockResolvedValue({
      text: 'Customer [PERSON_1] ([EMAIL_1])',
      stats: { total_replacements: 2, unique_entities: 2, counts_by_type: { PERSON: 1, EMAIL: 1 } },
      warnings: [],
      has_session: true,
      session_entry_count: 2,
    }),
    rehydrate: vi.fn().mockResolvedValue({
      text: '',
      replaced_count: 0,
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
        token_locale: 'en',
        custom_rules: [],
      },
    }),
    exportRulePack: vi.fn().mockResolvedValue('{}'),
    dispose: vi.fn(),
  };
}

describe('Bilingual ES/EN i18n and token locale sync', () => {
  it('detects initial locale from navigator.language with Spanish fallback', () => {
    const originalLanguage = navigator.language;
    const setNavLang = (lang: string) => {
      Object.defineProperty(navigator, 'language', {
        value: lang,
        configurable: true,
      });
    };

    try {
      setNavLang('en-US');
      expect(detectInitialLocale()).toBe('en');

      setNavLang('en-GB');
      expect(detectInitialLocale()).toBe('en');

      setNavLang('es-CO');
      expect(detectInitialLocale()).toBe('es');

      setNavLang('es-ES');
      expect(detectInitialLocale()).toBe('es');

      setNavLang('fr-FR');
      expect(detectInitialLocale()).toBe('es');
    } finally {
      Object.defineProperty(navigator, 'language', {
        value: originalLanguage,
        configurable: true,
      });
    }
  });

  it('renders English UI, loads English synthetic sample, and forwards token_locale="en" to WASM', async () => {
    const engine = createMockEngine();
    const enDetection: WasmDetection = {
      id: 0,
      entity_type: 'email',
      category: 'EMAIL',
      start_utf8: 6,
      end_utf8: 26,
      start_utf16: 6,
      end_utf16: 26,
      confidence: 'high',
      detector_id: 'builtin.email',
    };
    vi.mocked(engine.analyze).mockResolvedValue([enDetection]);

    render(<App engineClient={engine} initialLocale="en" />);

    await waitFor(() => {
      expect(screen.getByText(/Local WebAssembly engine v0\.1\.0/i)).toBeInTheDocument();
    });

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toContain('Local Data Anonymization');
    expect(screen.getByRole('tab', { name: 'Anonymize' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Rehydrate' })).toBeInTheDocument();

    // Load English synthetic sample
    fireEvent.click(screen.getByRole('button', { name: /Load synthetic sample/i }));
    const textarea = screen.getByLabelText(/Original content to anonymize/i) as HTMLTextAreaElement;
    expect(textarea.value).toContain('Jane Doe');
    expect(textarea.value).toContain('jane.doe@example.com');

    // Direct transform forwards token_locale: 'en'
    fireEvent.click(screen.getByRole('button', { name: /Pseudonymize text/i }));
    await waitFor(() => {
      expect(engine.processFormat).toHaveBeenCalledWith(
        expect.stringContaining('Jane Doe'),
        'plain',
        expect.any(Object),
        expect.objectContaining({ token_locale: 'en' }),
        { mode: 'reversible' },
      );
    });

    // Two-step analyze & apply forwards locale: 'en'
    fireEvent.change(textarea, { target: { value: 'Email jane.doe@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Analyze and review/i }));
    await waitFor(() => {
      expect(screen.getByText(/Detections found \(1 active of 1\)/i)).toBeInTheDocument();
    });
    expect(engine.analyze).toHaveBeenCalledWith(
      'Email jane.doe@example.com',
      expect.objectContaining({ token_locale: 'en' }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Pseudonymize 1 selected/i }));
    await waitFor(() => {
      expect(engine.applyReviewed).toHaveBeenCalledWith(
        'Email jane.doe@example.com',
        [enDetection],
        { mode: 'reversible' },
        'en',
      );
    });
  });

  it('toggles between ES and EN live without writing to browser storage', async () => {
    const localSetSpy = vi.spyOn(Storage.prototype, 'setItem');
    const engine = createMockEngine();

    render(<App engineClient={engine} initialLocale="es" />);
    await waitFor(() => {
      expect(screen.getByText(/Motor local WebAssembly v0\.1\.0/i)).toBeInTheDocument();
    });
    expect(document.documentElement.lang).toBe('es');

    // Switch to English
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    expect(screen.getByRole('tab', { name: 'Anonymize' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Analyze and review/i })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toContain('Local Data Anonymization');

    // Switch back to Spanish
    fireEvent.click(screen.getByRole('button', { name: 'ES' }));
    expect(screen.getByRole('tab', { name: 'Anonimizar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Analizar y revisar/i })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('es');
    expect(document.title).toContain('Anonimización local');

    expect(localSetSpy).not.toHaveBeenCalled();
    localSetSpy.mockRestore();
  });
});
