import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import manifestJson from '../../../extension/manifest.json';
import { PopupApp } from '../extension/PopupApp';
import type { PopupEngineApi } from '../extension/wasmEngine';

function createPopupMockEngine(): PopupEngineApi {
  return {
    init: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: false,
      sessionEntryCount: 0,
    }),
    processFormat: vi.fn().mockResolvedValue({
      text: 'Contact [EMAIL_1]',
      stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { EMAIL: 1 } },
      warnings: [],
      has_session: true,
      session_entry_count: 1,
    }),
    rehydrate: vi.fn().mockResolvedValue({
      text: 'Reply to jane@example.com',
      replaced_count: 1,
      unknown_tokens: [],
      unused_session_tokens: [],
    }),
    parseRulePack: vi.fn().mockResolvedValue({
      format: 'piiwash-rules-v1',
      name: 'Support Preset',
      description: null,
      pack_rule_count: 2,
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
    exportEncryptedSession: vi.fn().mockResolvedValue('{"format":"piiwash-session-v1"}'),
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
  };
}

describe('Browser Extension (Manifest V3) security and Popup UI', () => {
  it('enforces least-privilege MV3 manifest with zero host permissions and strict CSP', () => {
    const manifest = manifestJson as {
      manifest_version: number;
      permissions?: string[];
      host_permissions?: string[];
      content_scripts?: unknown[];
      content_security_policy?: { extension_pages?: string };
      browser_specific_settings?: { gecko?: { id?: string } };
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual([]);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.browser_specific_settings?.gecko?.id).toBeTruthy();

    const csp = manifest.content_security_policy?.extension_pages ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('http:');
    expect(csp).not.toContain('https:');
    expect(csp).not.toContain('*');
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('anonymizes and rehydrates locally inside the popup with ES/EN toggle and zero storage/network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected network call in extension popup!');
    });
    const localSetSpy = vi.spyOn(Storage.prototype, 'setItem');
    const engine = createPopupMockEngine();

    render(<PopupApp engineClient={engine} initialLocale="es" />);
    await waitFor(() => expect(screen.getByText(/WASM local v0\.1\.0/i)).toBeInTheDocument());

    // Switch popup to English
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    expect(screen.getByText(/Local WASM v0\.1\.0/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Text to protect/i), {
      target: { value: 'Contact jane@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pseudonymize' }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Protected output/i)).toHaveTextContent('Contact [EMAIL_1]');
    });
    expect(engine.processFormat).toHaveBeenCalledWith(
      'Contact jane@example.com',
      'plain',
      expect.any(Object),
      expect.objectContaining({ token_locale: 'en' }),
      { mode: 'reversible' },
    );

    // Switch to Rehydrate tab and restore tokens
    fireEvent.click(screen.getByRole('tab', { name: /Rehydrate/i }));
    fireEvent.change(screen.getByLabelText(/LLM reply containing tokens/i), {
      target: { value: 'Reply to [EMAIL_1]' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Rehydrate' }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Restored output/i)).toHaveTextContent(
        'Reply to jane@example.com',
      );
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localSetSpy).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Local passphrase for \.piiwash\.enc/i)).toHaveAttribute(
      'autocomplete',
      'off',
    );
    expect(screen.getByLabelText(/Restored output/i)).toHaveAttribute('translate', 'no');
  });
});
