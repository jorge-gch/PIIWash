import { describe, expect, it, vi } from 'vitest';
import { PiiWashWorkerClient } from '../services/piiwashClient';
import {
  DEFAULT_DETECTOR_CONFIG,
  DEFAULT_FORMAT_OPTIONS,
  type WorkerRequest,
  type WorkerResponse,
} from '../types/piiwash';

class MockWorker {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: WorkerRequest[] = [];
  terminated = false;

  postMessage(message: WorkerRequest): void {
    this.posted.push(message);
  }

  emit(response: WorkerResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('PiiWashWorkerClient', () => {
  it('correlates RPC requests and resolves typed payloads', async () => {
    const mock = new MockWorker();
    const client = new PiiWashWorkerClient(mock as unknown as Worker);

    const initPromise = client.init();
    expect(mock.posted).toHaveLength(1);
    expect(mock.posted[0]).toEqual({ id: 1, type: 'init' });

    mock.emit({
      id: 1,
      ok: true,
      payload: { version: '0.1.0', hasSession: false, sessionEntryCount: 0 },
    });

    await expect(initPromise).resolves.toEqual({
      version: '0.1.0',
      hasSession: false,
      sessionEntryCount: 0,
    });

    const formatPromise = client.processFormat(
      'correo: ana@example.com',
      'plain',
      DEFAULT_FORMAT_OPTIONS,
      DEFAULT_DETECTOR_CONFIG,
      { mode: 'reversible' },
    );
    expect(mock.posted[1]?.type).toBe('processFormat');

    mock.emit({
      id: 2,
      ok: true,
      payload: {
        text: 'correo: [CORREO_1]',
        stats: { total_replacements: 1, unique_entities: 1, counts_by_type: { CORREO: 1 } },
        warnings: [],
        has_session: true,
        session_entry_count: 1,
      },
    });

    const res = await formatPromise;
    expect(res.text).toBe('correo: [CORREO_1]');
    expect(res.has_session).toBe(true);

    const extPromise = client.analyzeWithExternal(
      'Juan Pérez en Bogotá',
      DEFAULT_DETECTOR_CONFIG,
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
    expect(mock.posted[2]?.type).toBe('analyzeWithExternal');
    mock.emit({ id: 3, ok: true, payload: [] });
    await expect(extPromise).resolves.toEqual([]);

    client.dispose();
    expect(mock.terminated).toBe(true);
  });

  it('rejects cleanly when worker returns an error response', async () => {
    const mock = new MockWorker();
    const client = new PiiWashWorkerClient(mock as unknown as Worker);

    const promise = client.rehydrate('[CORREO_1]');
    mock.emit({ id: 1, ok: false, error: 'no active reversible session map loaded' });

    await expect(promise).rejects.toThrow('no active reversible session map loaded');
    vi.restoreAllMocks();
    client.dispose();
  });

  it('rejects in-flight and subsequent calls after dispose()', async () => {
    const mock = new MockWorker();
    const client = new PiiWashWorkerClient(mock as unknown as Worker);

    const inflight = client.init();
    client.dispose();
    await expect(inflight).rejects.toThrow(/terminated/i);
    await expect(client.init()).rejects.toThrow(/disposed/i);
  });
});
