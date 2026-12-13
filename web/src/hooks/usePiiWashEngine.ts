import { useCallback, useEffect, useRef, useState } from 'react';
import { PiiWashWorkerClient } from '../services/piiwashClient';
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
} from '../types/piiwash';

export interface PiiWashEngineApi {
  init: () => Promise<EngineStatus>;
  analyze: (text: string, config: DetectorConfig) => Promise<WasmDetection[]>;
  analyzeWithExternal: (
    text: string,
    config: DetectorConfig,
    external: ExternalDetectionInput[],
  ) => Promise<WasmDetection[]>;
  applyReviewed: (
    text: string,
    approved: WasmDetection[],
    mode: TransformMode,
    locale?: TokenLocale,
  ) => Promise<WasmTransformResult>;
  processFormat: (
    text: string,
    format: InputFormat,
    options: FormatOptions,
    config: DetectorConfig,
    mode: TransformMode,
  ) => Promise<WasmTransformResult>;
  rehydrate: (text: string) => Promise<WasmRehydrateResult>;
  exportEncryptedSession: (passphrase: string) => Promise<string>;
  importEncryptedSession: (envelopeJson: string, passphrase: string) => Promise<EngineStatus>;
  clearSession: () => Promise<EngineStatus>;
  parseRulePack: (json: string, baseConfig: DetectorConfig) => Promise<WasmRulePackResult>;
  exportRulePack: (
    name: string,
    config: DetectorConfig,
    description?: string,
  ) => Promise<string>;
  dispose: () => void;
}

export interface UsePiiWashEngineResult {
  status: EngineStatus | null;
  isReady: boolean;
  isBusy: boolean;
  initError: string | null;
  analyze: (text: string, config: DetectorConfig) => Promise<WasmDetection[]>;
  analyzeWithExternal: (
    text: string,
    config: DetectorConfig,
    external: ExternalDetectionInput[],
  ) => Promise<WasmDetection[]>;
  applyReviewed: (
    text: string,
    approved: WasmDetection[],
    mode: TransformMode,
    locale?: TokenLocale,
  ) => Promise<WasmTransformResult>;
  processFormat: (
    text: string,
    format: InputFormat,
    options: FormatOptions,
    config: DetectorConfig,
    mode: TransformMode,
  ) => Promise<WasmTransformResult>;
  rehydrate: (text: string) => Promise<WasmRehydrateResult>;
  exportEncryptedSession: (passphrase: string) => Promise<string>;
  importEncryptedSession: (envelopeJson: string, passphrase: string) => Promise<EngineStatus>;
  clearSession: () => Promise<EngineStatus>;
  parseRulePack: (json: string, baseConfig: DetectorConfig) => Promise<WasmRulePackResult>;
  exportRulePack: (
    name: string,
    config: DetectorConfig,
    description?: string,
  ) => Promise<string>;
}

export function usePiiWashEngine(injectedClient?: PiiWashEngineApi): UsePiiWashEngineResult {
  const clientRef = useRef<PiiWashEngineApi | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const ownsClient = !injectedClient;
    const client = injectedClient ?? new PiiWashWorkerClient();
    clientRef.current = client;

    client
      .init()
      .then((initialStatus) => {
        if (active) {
          setStatus(initialStatus);
          setInitError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setInitError(
            err instanceof Error
              ? err.message
              : 'No se pudo inicializar el motor WebAssembly local.',
          );
        }
      });

    return () => {
      active = false;
      if (ownsClient) {
        client.dispose();
      }
      clientRef.current = null;
    };
  }, [injectedClient]);

  const runBusy = useCallback(async <T,>(fn: (client: PiiWashEngineApi) => Promise<T>): Promise<T> => {
    const client = clientRef.current;
    if (!client) {
      throw new Error('El motor local aún no está listo.');
    }
    setIsBusy(true);
    try {
      return await fn(client);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const analyze = useCallback(
    (text: string, config: DetectorConfig) => runBusy((c) => c.analyze(text, config)),
    [runBusy],
  );

  const analyzeWithExternal = useCallback(
    (text: string, config: DetectorConfig, external: ExternalDetectionInput[]) =>
      runBusy((c) => c.analyzeWithExternal(text, config, external)),
    [runBusy],
  );

  const applyReviewed = useCallback(
    async (
      text: string,
      approved: WasmDetection[],
      mode: TransformMode,
      locale?: TokenLocale,
    ) => {
      const res = await runBusy((c) => c.applyReviewed(text, approved, mode, locale));
      setStatus((prev) => ({
        version: prev?.version ?? '0.1.0',
        hasSession: res.has_session,
        sessionEntryCount: res.session_entry_count,
      }));
      return res;
    },
    [runBusy],
  );

  const processFormat = useCallback(
    async (
      text: string,
      format: InputFormat,
      options: FormatOptions,
      config: DetectorConfig,
      mode: TransformMode,
    ) => {
      const res = await runBusy((c) => c.processFormat(text, format, options, config, mode));
      setStatus((prev) => ({
        version: prev?.version ?? '0.1.0',
        hasSession: res.has_session,
        sessionEntryCount: res.session_entry_count,
      }));
      return res;
    },
    [runBusy],
  );

  const rehydrate = useCallback(
    (text: string) => runBusy((c) => c.rehydrate(text)),
    [runBusy],
  );

  const exportEncryptedSession = useCallback(
    (passphrase: string) => runBusy((c) => c.exportEncryptedSession(passphrase)),
    [runBusy],
  );

  const importEncryptedSession = useCallback(
    async (envelopeJson: string, passphrase: string) => {
      const nextStatus = await runBusy((c) => c.importEncryptedSession(envelopeJson, passphrase));
      setStatus(nextStatus);
      return nextStatus;
    },
    [runBusy],
  );

  const clearSession = useCallback(async () => {
    const nextStatus = await runBusy((c) => c.clearSession());
    setStatus(nextStatus);
    return nextStatus;
  }, [runBusy]);

  const parseRulePack = useCallback(
    (json: string, baseConfig: DetectorConfig) =>
      runBusy((c) => c.parseRulePack(json, baseConfig)),
    [runBusy],
  );

  const exportRulePack = useCallback(
    (name: string, config: DetectorConfig, description?: string) =>
      runBusy((c) => c.exportRulePack(name, config, description)),
    [runBusy],
  );

  return {
    status,
    isReady: status !== null && initError === null,
    isBusy,
    initError,
    analyze,
    analyzeWithExternal,
    applyReviewed,
    processFormat,
    rehydrate,
    exportEncryptedSession,
    importEncryptedSession,
    clearSession,
    parseRulePack,
    exportRulePack,
  };
}
