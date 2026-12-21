import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { PiiWashEngineApi } from '../hooks/usePiiWashEngine';
import type { LocalNerApi } from '../services/nerClient';
import type { EngineStatus, WasmDetection } from '../types/piiwash';

function createMockEngine(initialStatus?: Partial<EngineStatus>): PiiWashEngineApi {
  const status: EngineStatus = {
    version: '0.1.0',
    hasSession: false,
    sessionEntryCount: 0,
    ...initialStatus,
  };

  return {
    init: vi.fn().mockResolvedValue(status),
    analyze: vi.fn().mockResolvedValue([]),
    analyzeWithExternal: vi.fn().mockResolvedValue([]),
    applyReviewed: vi.fn().mockResolvedValue({
      text: '',
      stats: { total_replacements: 0, unique_entities: 0, counts_by_type: {} },
      warnings: [],
      has_session: false,
      session_entry_count: 0,
    }),
    processFormat: vi.fn().mockResolvedValue({
      text: '',
      stats: { total_replacements: 0, unique_entities: 0, counts_by_type: {} },
      warnings: [],
      has_session: false,
      session_entry_count: 0,
    }),
    rehydrate: vi.fn().mockResolvedValue({
      text: '',
      replaced_count: 0,
      unknown_tokens: [],
      unused_session_tokens: [],
    }),
    exportEncryptedSession: vi.fn().mockResolvedValue('{"format":"piiwash-session-v1"}'),
    importEncryptedSession: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: true,
      sessionEntryCount: 2,
    }),
    clearSession: vi.fn().mockResolvedValue({
      version: '0.1.0',
      hasSession: false,
      sessionEntryCount: 0,
    }),
    parseRulePack: vi.fn().mockResolvedValue({
      format: 'piiwash-rules-v1',
      name: 'Support Team Synthetic Preset',
      description: null,
      pack_rule_count: 2,
      config: {
        email: true,
        phone: true,
        document_id: true,
        credit_card: true,
        ip_address: true,
        token_locale: 'es',
        custom_rules: [
          {
            kind: 'regex',
            name: 'support_ticket',
            entity_type: { custom: 'TICKET' },
            pattern: '\\b(?:CASE|SUP)-\\d{4,8}\\b',
          },
          {
            kind: 'literal',
            name: 'internal_project',
            entity_type: 'organization',
            term: 'Project Orion',
            case_sensitive: false,
          },
        ],
      },
    }),
    exportRulePack: vi.fn().mockResolvedValue('{"format":"piiwash-rules-v1","name":"Exported"}'),
    dispose: vi.fn(),
  };
}

describe('PIIWash Web App', () => {
  it('supports two-step plain-text analysis, excluding a false positive, applying, and copying', async () => {
    const sampleInput = 'Correo ana@example.com e IP 192.0.2.42';
    const detections: WasmDetection[] = [
      {
        id: 0,
        entity_type: 'email',
        category: 'CORREO',
        start_utf8: 7,
        end_utf8: 22,
        start_utf16: 7,
        end_utf16: 22,
        confidence: 'high',
        detector_id: 'builtin.email',
      },
      {
        id: 1,
        entity_type: 'ip_address',
        category: 'IP',
        start_utf8: 28,
        end_utf8: 38,
        start_utf16: 28,
        end_utf16: 38,
        confidence: 'high',
        detector_id: 'builtin.ip',
      },
    ];

    const engine = createMockEngine();
    vi.mocked(engine.analyze).mockResolvedValue(detections);
    vi.mocked(engine.applyReviewed).mockResolvedValue({
      text: 'Correo [CORREO_1] e IP 192.0.2.42',
      stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { CORREO: 1 } },
      warnings: [],
      has_session: true,
      session_entry_count: 1,
    });

    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    try {
      render(<App engineClient={engine} initialLocale="es" />);

      await waitFor(() => {
        expect(screen.getByText(/Motor local WebAssembly v0.1.0/i)).toBeInTheDocument();
      });

      const textarea = screen.getByLabelText(/Contenido original a anonimizar/i);
      fireEvent.change(textarea, { target: { value: sampleInput } });

      fireEvent.click(screen.getByRole('button', { name: /Analizar y revisar/i }));

      await waitFor(() => {
        expect(screen.getByText(/Detecciones encontradas \(2 activas de 2\)/i)).toBeInTheDocument();
      });

      // Verify accessible region semantics and highlight toggle state.
      const previewRegion = screen.getByRole('region', { name: /Vista previa/i });
      expect(previewRegion).toHaveAttribute('translate', 'no');
      const emailMark = screen.getByRole('button', { name: /ana@example\.com/i });
      expect(emailMark).toHaveAttribute('aria-pressed', 'true');

      // Exclude the IP detection via checkbox in the review list (skipping the NER opt-in toggle).
      const reviewCheckboxes = screen
        .getAllByRole('checkbox')
        .filter((el) => !el.closest('section[aria-label*="NER"]'));
      expect(reviewCheckboxes).toHaveLength(2);
      fireEvent.click(reviewCheckboxes[1]);

      expect(screen.getByText(/Detecciones encontradas \(1 activas de 2\)/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Seudonimizar 1 seleccionadas/i }));

      await waitFor(() => {
        expect(screen.getByLabelText(/Texto anonimizado/i)).toHaveTextContent(
          'Correo [CORREO_1] e IP 192.0.2.42',
        );
      });

      // Ensure only the approved email detection was forwarded to WASM.
      expect(engine.applyReviewed).toHaveBeenCalledWith(
        sampleInput,
        [detections[0]],
        { mode: 'reversible' },
        'es',
      );

      fireEvent.click(screen.getByRole('button', { name: /Copiar resultado/i }));
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith('Correo [CORREO_1] e IP 192.0.2.42');
        expect(screen.getByRole('button', { name: /Resultado copiado/i })).toBeInTheDocument();
      });
    } finally {
      if (originalClipboard) {
        Object.defineProperty(navigator, 'clipboard', originalClipboard);
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
    }
  });

  it('switches to irreversible mode with explicit warning and executes without session', async () => {
    const engine = createMockEngine();
    vi.mocked(engine.processFormat).mockResolvedValue({
      text: 'Correo [CORREO]',
      stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { CORREO: 1 } },
      warnings: [],
      has_session: false,
      session_entry_count: 0,
    });

    render(<App engineClient={engine} initialLocale="es" />);
    await waitFor(() => expect(engine.init).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Redacción irreversible/i }));
    expect(screen.getByText(/Modo irreversible activo/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Contenido original a anonimizar/i), {
      target: { value: 'Correo ana@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Aplicar redacción irreversible/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sin mapa \(irreversible\)/i)).toBeInTheDocument();
    });
    expect(engine.processFormat).toHaveBeenCalledWith(
      'Correo ana@example.com',
      'plain',
      expect.any(Object),
      expect.any(Object),
      { mode: 'irreversible', style: 'category_tag' },
    );
  });

  it('rehydrates tokenized LLM responses and surfaces unknown and unused tokens', async () => {
    const engine = createMockEngine({ hasSession: true, sessionEntryCount: 2 });
    vi.mocked(engine.rehydrate).mockResolvedValue({
      text: 'Responder a ana@example.com y revisar [PERSONA_9].',
      replaced_count: 1,
      unknown_tokens: ['[PERSONA_9]'],
      unused_session_tokens: ['[DOCUMENTO_1]'],
    });

    render(<App engineClient={engine} initialLocale="es" />);
    await waitFor(() => expect(screen.getByText(/Sesión en memoria: 2 entidades/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('tab', { name: /Rehidratar/i }));

    fireEvent.change(screen.getByLabelText(/Texto con tokens para rehidratar/i), {
      target: { value: 'Responder a [CORREO_1] y revisar [PERSONA_9].' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Rehidratar respuesta/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Resultado rehidratado/i)).toHaveTextContent(
        'Responder a ana@example.com y revisar [PERSONA_9].',
      );
    });
    expect(screen.getByText(/Tokens desconocidos/i)).toBeInTheDocument();
    expect(screen.getByText('[PERSONA_9]')).toBeInTheDocument();
    expect(screen.getByText('[DOCUMENTO_1]')).toBeInTheDocument();
  });

  it('merges optional local ONNX NER detections with Rust engine via analyzeWithExternal', async () => {
    const engine = createMockEngine();
    const ner: LocalNerApi = {
      loadFromSelfOrigin: vi.fn().mockResolvedValue({
        label: 'model_quantized.onnx',
        source: 'self_origin',
        vocabSize: 119547,
        labelCount: 9,
      }),
      loadFromLocalFiles: vi.fn(),
      detect: vi.fn().mockResolvedValue({
        detections: [
          {
            entity_type: 'person',
            start_utf16: 0,
            end_utf16: 10,
            confidence: 'high',
            detector_id: 'ner.onnx',
          },
        ],
        inferenceMs: 42,
        windowCount: 1,
      }),
      unload: vi.fn().mockResolvedValue(undefined),
      dispose: vi.fn(),
    };

    const mergedDetections: WasmDetection[] = [
      {
        id: 0,
        entity_type: 'person',
        category: 'PERSONA',
        start_utf8: 0,
        end_utf8: 11,
        start_utf16: 0,
        end_utf16: 10,
        confidence: 'high',
        detector_id: 'ner.onnx',
      },
      {
        id: 1,
        entity_type: 'email',
        category: 'CORREO',
        start_utf8: 13,
        end_utf8: 29,
        start_utf16: 12,
        end_utf16: 28,
        confidence: 'high',
        detector_id: 'builtin.email',
      },
    ];
    vi.mocked(engine.analyzeWithExternal).mockResolvedValue(mergedDetections);

    render(<App engineClient={engine} nerClient={ner} initialLocale="es" />);
    await waitFor(() => expect(engine.init).toHaveBeenCalled());

    // Opt into local NER and load model from /models/ner
    fireEvent.click(screen.getByLabelText(/Detección neuronal local \(NER ONNX\)/i));
    fireEvent.click(screen.getByRole('button', { name: /Cargar modelo local \(\/models\/ner\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/Modelo activo: model_quantized\.onnx/i)).toBeInTheDocument();
    });

    const input = 'Juan Pérez <juan@example.com>';
    fireEvent.change(screen.getByLabelText(/Contenido original a anonimizar/i), {
      target: { value: input },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analizar y revisar/i }));

    await waitFor(() => {
      expect(screen.getByText(/Detecciones encontradas \(2 activas de 2\)/i)).toBeInTheDocument();
    });

    expect(ner.detect).toHaveBeenCalledWith(input, expect.any(Object));
    expect(engine.analyzeWithExternal).toHaveBeenCalledWith(
      input,
      expect.any(Object),
      [
        {
          entity_type: 'person',
          start_utf16: 0,
          end_utf16: 10,
          confidence: 'high',
          detector_id: 'ner.onnx',
        },
      ],
    );
  });

  it('displays offline indicator and PWA install action when browser fires offline/beforeinstallprompt', async () => {
    const engine = createMockEngine();
    render(<App engineClient={engine} initialLocale="es" />);
    await waitFor(() => expect(engine.init).toHaveBeenCalled());

    // Trigger offline event
    fireEvent(window, new Event('offline'));
    expect(screen.getByText(/Modo sin conexión activo/i)).toBeInTheDocument();

    // Trigger deferred install prompt
    const promptMock = vi.fn().mockResolvedValue(undefined);
    const installEvent = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: promptMock,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    fireEvent(window, installEvent);

    const installButton = screen.getByRole('button', { name: /Instalar app/i });
    expect(installButton).toBeInTheDocument();
    fireEvent.click(installButton);

    await waitFor(() => {
      expect(promptMock).toHaveBeenCalledTimes(1);
    });
  });

  it('loads and applies a Team Rule Pack preset inside PrivacySettingsPanel via WASM', async () => {
    const engine = createMockEngine();
    render(<App engineClient={engine} initialLocale="es" />);
    await waitFor(() => expect(engine.init).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Configuración de detectores/i }));
    fireEvent.click(screen.getByRole('button', { name: /Cargar preset de ejemplo/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Paquete aplicado: Support Team Synthetic Preset \(2 reglas propias\)/i),
      ).toBeInTheDocument();
    });
    expect(engine.parseRulePack).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Regex support_ticket/i)).toBeInTheDocument();
  });

  it('announces vault passphrase mismatch with role="alert" and supports tab arrow navigation', async () => {
    const engine = createMockEngine({ hasSession: true, sessionEntryCount: 1 });
    render(<App engineClient={engine} initialLocale="es" />);
    await waitFor(() => expect(engine.init).toHaveBeenCalled());

    const anonTab = screen.getByRole('tab', { name: /Anonimizar/i });
    anonTab.focus();
    fireEvent.keyDown(anonTab, { key: 'ArrowRight' });

    const rehydrateTab = screen.getByRole('tab', { name: /Rehidratar/i });
    expect(rehydrateTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.change(screen.getByPlaceholderText(/^Contraseña$/i), {
      target: { value: 'pass-a' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Confirmar/i), {
      target: { value: 'pass-b' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Cifrar y descargar/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });
});
