import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_NER_CATEGORIES, type NerCategoryFilter } from '../ner/bioDecoder';
import { NerWorkerClient, type LocalNerApi } from '../services/nerClient';
import type { NerDetectResult, NerLifecycleState, NerModelInfo } from '../types/ner';

export interface UseLocalNerResult {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  lifecycle: NerLifecycleState;
  modelInfo: NerModelInfo | null;
  error: string | null;
  categories: NerCategoryFilter;
  setCategories: (next: NerCategoryFilter) => void;
  minConfidence: number;
  setMinConfidence: (value: number) => void;
  lastInferenceMs: number | null;
  loadFromSelfOrigin: (basePath?: string) => Promise<void>;
  loadFromLocalFiles: (files: FileList | File[]) => Promise<void>;
  detect: (text: string) => Promise<NerDetectResult>;
  unload: () => Promise<void>;
}

/**
 * Manages the optional local ONNX Runtime Web NER worker lazily:
 * zero ONNX code or worker threads are spawned unless the user opts in.
 */
export function useLocalNer(injectedClient?: LocalNerApi): UseLocalNerResult {
  const clientRef = useRef<LocalNerApi | null>(injectedClient ?? null);
  const ownsClientRef = useRef(!injectedClient);

  const [enabled, setEnabled] = useState(false);
  const [lifecycle, setLifecycle] = useState<NerLifecycleState>('idle');
  const [modelInfo, setModelInfo] = useState<NerModelInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<NerCategoryFilter>(DEFAULT_NER_CATEGORIES);
  const [minConfidence, setMinConfidence] = useState(0.65);
  const [lastInferenceMs, setLastInferenceMs] = useState<number | null>(null);

  const getOrCreateClient = useCallback((): LocalNerApi => {
    if (!clientRef.current) {
      clientRef.current = new NerWorkerClient();
      ownsClientRef.current = true;
    }
    return clientRef.current;
  }, []);

  useEffect(() => {
    return () => {
      if (ownsClientRef.current && clientRef.current) {
        clientRef.current.dispose();
        clientRef.current = null;
      }
    };
  }, []);

  const loadFromSelfOrigin = useCallback(
    async (basePath = '/models/ner') => {
      setLifecycle('loading');
      setError(null);
      try {
        const client = getOrCreateClient();
        const info = await client.loadFromSelfOrigin(basePath);
        setModelInfo(info);
        setLifecycle('ready');
        setEnabled(true);
      } catch (err) {
        setLifecycle('error');
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el modelo NER local desde /models/ner.',
        );
      }
    },
    [getOrCreateClient],
  );

  const loadFromLocalFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      const modelFile = list.find((f) => f.name.toLowerCase().endsWith('.onnx'));
      const vocabFile = list.find(
        (f) =>
          f.name.toLowerCase() === 'vocab.txt' ||
          f.name.toLowerCase() === 'tokenizer.json' ||
          f.name.toLowerCase().endsWith('.txt'),
      );
      const configFile = list.find(
        (f) =>
          f.name.toLowerCase() === 'config.json' ||
          (f.name.toLowerCase().endsWith('.json') && f !== vocabFile),
      );

      if (!modelFile || !vocabFile || !configFile) {
        setLifecycle('error');
        setError(
          'Selecciona los 3 archivos locales del modelo: un archivo .onnx, vocab.txt (o tokenizer.json) y config.json.',
        );
        return;
      }

      setLifecycle('loading');
      setError(null);
      try {
        const [modelBytes, vocabText, configJson] = await Promise.all([
          modelFile.arrayBuffer(),
          vocabFile.text(),
          configFile.text(),
        ]);
        const client = getOrCreateClient();
        const info = await client.loadFromLocalFiles({
          modelBytes,
          vocabText,
          configJson,
          modelLabel: modelFile.name,
        });
        setModelInfo(info);
        setLifecycle('ready');
        setEnabled(true);
      } catch (err) {
        setLifecycle('error');
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo inicializar el modelo ONNX desde los archivos seleccionados.',
        );
      }
    },
    [getOrCreateClient],
  );

  const detect = useCallback(
    async (text: string): Promise<NerDetectResult> => {
      const client = clientRef.current;
      if (!client || lifecycle !== 'ready') {
        return { detections: [], inferenceMs: 0, windowCount: 0 };
      }
      const res = await client.detect(text, { minConfidence, categories });
      setLastInferenceMs(res.inferenceMs);
      return res;
    },
    [categories, lifecycle, minConfidence],
  );

  const unload = useCallback(async () => {
    const client = clientRef.current;
    if (client) {
      await client.unload();
    }
    setModelInfo(null);
    setLastInferenceMs(null);
    setLifecycle('idle');
    setEnabled(false);
    setError(null);
  }, []);

  return {
    enabled,
    setEnabled,
    lifecycle,
    modelInfo,
    error,
    categories,
    setCategories,
    minConfidence,
    setMinConfidence,
    lastInferenceMs,
    loadFromSelfOrigin,
    loadFromLocalFiles,
    detect,
    unload,
  };
}
