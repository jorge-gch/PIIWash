import type {
  NerDetectOptions,
  NerDetectResult,
  NerModelInfo,
  NerWorkerRequest,
  NerWorkerRequestBody,
  NerWorkerResponse,
} from '../types/ner';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

export interface LocalNerApi {
  loadFromSelfOrigin: (basePath?: string) => Promise<NerModelInfo>;
  loadFromLocalFiles: (params: {
    modelBytes: ArrayBuffer;
    vocabText: string;
    configJson: string;
    modelLabel: string;
  }) => Promise<NerModelInfo>;
  detect: (text: string, options: NerDetectOptions) => Promise<NerDetectResult>;
  unload: () => Promise<void>;
  dispose: () => void;
}

/**
 * Strongly-typed RPC client for the dedicated local ONNX Runtime Web NER worker.
 * Transfers `.onnx` model ArrayBuffers with zero-copy ownership transfer.
 */
export class NerWorkerClient implements LocalNerApi {
  private readonly worker: Worker;
  private nextId = 1;
  private disposed = false;
  private readonly pending = new Map<number, PendingCall>();

  constructor(worker?: Worker) {
    this.worker =
      worker ??
      new Worker(new URL('../workers/ner.worker.ts', import.meta.url), {
        type: 'module',
      });

    this.worker.onmessage = (event: MessageEvent<NerWorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);

      if (msg.ok) {
        entry.resolve(msg.payload);
      } else {
        entry.reject(new Error(msg.error));
      }
    };

    this.worker.onerror = (event: ErrorEvent) => {
      const detail = event?.message ? `: ${event.message}` : '';
      const err = new Error(`Local ONNX NER worker encountered an unexpected error${detail}`);
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    };

    this.worker.onmessageerror = () => {
      const err = new Error('Local ONNX NER worker returned an unreadable message');
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    };
  }

  private call<T>(body: NerWorkerRequestBody, transfer?: Transferable[]): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('NER worker client has been disposed'));
    }
    const id = this.nextId++;
    const payload: NerWorkerRequest = { ...body, id };

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
      });
      if (transfer && transfer.length > 0) {
        this.worker.postMessage(payload, transfer);
      } else {
        this.worker.postMessage(payload);
      }
    });
  }

  loadFromSelfOrigin(basePath = '/models/ner'): Promise<NerModelInfo> {
    return this.call<NerModelInfo>({ type: 'loadFromSelfOrigin', basePath });
  }

  loadFromLocalFiles(params: {
    modelBytes: ArrayBuffer;
    vocabText: string;
    configJson: string;
    modelLabel: string;
  }): Promise<NerModelInfo> {
    return this.call<NerModelInfo>(
      {
        type: 'loadFromLocalFiles',
        modelBytes: params.modelBytes,
        vocabText: params.vocabText,
        configJson: params.configJson,
        modelLabel: params.modelLabel,
      },
      [params.modelBytes],
    );
  }

  detect(text: string, options: NerDetectOptions): Promise<NerDetectResult> {
    return this.call<NerDetectResult>({ type: 'detect', text, options });
  }

  async unload(): Promise<void> {
    await this.call<{ unloaded: boolean }>({ type: 'unload' });
  }

  dispose(): void {
    this.disposed = true;
    this.worker.terminate();
    const err = new Error('NER worker terminated');
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }
}
