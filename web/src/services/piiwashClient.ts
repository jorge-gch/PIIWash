import type {
  DetectorConfig,
  EngineStatus,
  ExternalDetectionInput,
  FormatOptions,
  InputFormat,
  TokenLocale,
  TransformMode,
  WasmDetection,
  WasmRehydrateResult,
  WasmRulePackResult,
  WasmTransformResult,
  WorkerRequest,
  WorkerRequestBody,
  WorkerResponse,
} from '../types/piiwash';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

/**
 * Strongly-typed RPC client communicating with the local PIIWash WebAssembly Web Worker.
 * Runs all PII detection, formatting, and Argon2id + XChaCha20-Poly1305 encryption off the UI thread.
 */
export class PiiWashWorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private disposed = false;
  private readonly pending = new Map<number, PendingCall>();

  constructor(worker?: Worker) {
    this.worker =
      worker ??
      new Worker(new URL('../workers/piiwash.worker.ts', import.meta.url), {
        type: 'module',
      });

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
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
      const err = new Error(`Local WebAssembly worker encountered an unexpected error${detail}`);
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    };

    this.worker.onmessageerror = () => {
      const err = new Error('Local WebAssembly worker returned an unreadable message');
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    };
  }

  private call<T>(requestWithoutId: WorkerRequestBody): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('Worker client has been disposed'));
    }
    const id = this.nextId++;
    const payload: WorkerRequest = { ...requestWithoutId, id };

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
      });
      this.worker.postMessage(payload);
    });
  }

  init(): Promise<EngineStatus> {
    return this.call<EngineStatus>({ type: 'init' });
  }

  analyze(text: string, config: DetectorConfig): Promise<WasmDetection[]> {
    return this.call<WasmDetection[]>({ type: 'analyze', text, config });
  }

  analyzeWithExternal(
    text: string,
    config: DetectorConfig,
    external: ExternalDetectionInput[],
  ): Promise<WasmDetection[]> {
    return this.call<WasmDetection[]>({ type: 'analyzeWithExternal', text, config, external });
  }

  applyReviewed(
    text: string,
    approved: WasmDetection[],
    mode: TransformMode,
    locale?: TokenLocale,
  ): Promise<WasmTransformResult> {
    return this.call<WasmTransformResult>({ type: 'applyReviewed', text, approved, mode, locale });
  }

  processFormat(
    text: string,
    format: InputFormat,
    options: FormatOptions,
    config: DetectorConfig,
    mode: TransformMode,
  ): Promise<WasmTransformResult> {
    return this.call<WasmTransformResult>({
      type: 'processFormat',
      text,
      format,
      options,
      config,
      mode,
    });
  }

  rehydrate(text: string): Promise<WasmRehydrateResult> {
    return this.call<WasmRehydrateResult>({ type: 'rehydrate', text });
  }

  exportEncryptedSession(passphrase: string): Promise<string> {
    return this.call<string>({ type: 'exportEncryptedSession', passphrase });
  }

  importEncryptedSession(envelopeJson: string, passphrase: string): Promise<EngineStatus> {
    return this.call<EngineStatus>({ type: 'importEncryptedSession', envelopeJson, passphrase });
  }

  clearSession(): Promise<EngineStatus> {
    return this.call<EngineStatus>({ type: 'clearSession' });
  }

  parseRulePack(json: string, baseConfig: DetectorConfig): Promise<WasmRulePackResult> {
    return this.call<WasmRulePackResult>({ type: 'parseRulePack', json, baseConfig });
  }

  exportRulePack(
    name: string,
    config: DetectorConfig,
    description?: string,
  ): Promise<string> {
    return this.call<string>({ type: 'exportRulePack', name, description, config });
  }

  dispose(): void {
    this.disposed = true;
    this.worker.terminate();
    const err = new Error('Worker terminated');
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }
}
