import { describe, expect, it } from 'vitest';
import { DEFAULT_NER_CATEGORIES } from '../ner/bioDecoder';
import { NerWorkerClient } from '../services/nerClient';
import type { NerWorkerRequest, NerWorkerResponse } from '../types/ner';

class MockNerWorker {
  onmessage: ((event: MessageEvent<NerWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: Array<{ msg: NerWorkerRequest; transfer?: Transferable[] }> = [];
  terminated = false;

  postMessage(msg: NerWorkerRequest, transfer?: Transferable[]): void {
    this.posted.push({ msg, transfer });
  }

  emit(response: NerWorkerResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<NerWorkerResponse>);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('NerWorkerClient', () => {
  it('transfers model ArrayBuffers zero-copy and resolves NER detections', async () => {
    const mock = new MockNerWorker();
    const client = new NerWorkerClient(mock as unknown as Worker);

    const buf = new ArrayBuffer(16);
    const loadPromise = client.loadFromLocalFiles({
      modelBytes: buf,
      vocabText: '[PAD]\n[UNK]\n[CLS]\n[SEP]\nJuan',
      configJson: '{"id2label":{"0":"O","1":"B-PER"}}',
      modelLabel: 'model_quantized.onnx',
    });

    expect(mock.posted).toHaveLength(1);
    expect(mock.posted[0].msg.type).toBe('loadFromLocalFiles');
    expect(mock.posted[0].transfer).toEqual([buf]);

    mock.emit({
      id: 1,
      ok: true,
      payload: {
        label: 'model_quantized.onnx',
        source: 'local_files',
        vocabSize: 5,
        labelCount: 2,
      },
    });
    await expect(loadPromise).resolves.toMatchObject({
      label: 'model_quantized.onnx',
      source: 'local_files',
    });

    const detectPromise = client.detect('Juan', {
      minConfidence: 0.65,
      categories: DEFAULT_NER_CATEGORIES,
    });
    mock.emit({
      id: 2,
      ok: true,
      payload: {
        detections: [
          {
            entity_type: 'person',
            start_utf16: 0,
            end_utf16: 4,
            confidence: 'high',
            detector_id: 'ner.onnx',
          },
        ],
        inferenceMs: 18,
        windowCount: 1,
      },
    });

    const res = await detectPromise;
    expect(res.detections).toHaveLength(1);
    expect(res.inferenceMs).toBe(18);

    client.dispose();
    expect(mock.terminated).toBe(true);
  });

  it('rejects in-flight and subsequent calls after dispose()', async () => {
    const mock = new MockNerWorker();
    const client = new NerWorkerClient(mock as unknown as Worker);

    const inflight = client.loadFromSelfOrigin('/models/ner');
    client.dispose();
    await expect(inflight).rejects.toThrow(/terminated/i);
    await expect(client.loadFromSelfOrigin('/models/ner')).rejects.toThrow(/disposed/i);
  });
});
