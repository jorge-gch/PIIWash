import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { PiiWashEngineApi } from '../hooks/usePiiWashEngine';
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

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<App engineClient={engine} />);

    await waitFor(() => {
      expect(screen.getByText(/Motor local WebAssembly v0.1.0/i)).toBeInTheDocument();
    });

    const textarea = screen.getByLabelText(/Contenido original a anonimizar/i);
    fireEvent.change(textarea, { target: { value: sampleInput } });

    fireEvent.click(screen.getByRole('button', { name: /Analizar y revisar/i }));

    await waitFor(() => {
      expect(screen.getByText(/Detecciones encontradas \(2 activas de 2\)/i)).toBeInTheDocument();
    });

    // Exclude the IP detection via checkbox in the review list.
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[1]);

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
    );

    fireEvent.click(screen.getByRole('button', { name: /Copiar resultado/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('Correo [CORREO_1] e IP 192.0.2.42');
      expect(screen.getByRole('button', { name: /Resultado copiado/i })).toBeInTheDocument();
    });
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

    render(<App engineClient={engine} />);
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

    render(<App engineClient={engine} />);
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
});
