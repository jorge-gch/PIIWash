/// <reference lib="webworker" />

import * as ort from 'onnxruntime-web/wasm';
import {
  decodeBioLogits,
  mergeWindowDetections,
  parseId2Label,
  type ScoredEntityCandidate,
} from '../ner/bioDecoder';
import { WordPieceTokenizer } from '../ner/wordpiece';
import type {
  NerDetectOptions,
  NerDetectResult,
  NerModelInfo,
  NerWorkerRequest,
  NerWorkerResponse,
} from '../types/ner';

interface LoadedNerModel {
  session: ort.InferenceSession;
  tokenizer: WordPieceTokenizer;
  id2label: Record<number, string>;
  numLabels: number;
  maxSeqLen: number;
  info: NerModelInfo;
}

let loadedModel: LoadedNerModel | null = null;

function configureLocalOrtRuntime(): void {
  // Always load ONNX Runtime WebAssembly binaries strictly from `'self'` (zero CDN).
  ort.env.wasm.wasmPaths = `${self.location.origin}/ort/`;
  // Single-threaded WASM inside a dedicated Web Worker avoids requiring COOP/COEP headers.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
}

function assertRelativeSameOriginPath(basePath: string): string {
  const trimmed = basePath.trim().replace(/\/+$/, '');
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('://')) {
    throw new Error('Model path must be a same-origin relative path (e.g. /models/ner).');
  }
  return trimmed;
}

async function fetchFirstAvailable(urls: string[]): Promise<{ url: string; response: Response }> {
  for (const url of urls) {
    const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
    if (res.ok) {
      return { url, response: res };
    }
  }
  throw new Error(
    `Local NER model files were not found under ${urls[0].split('/').slice(0, -1).join('/')}. ` +
      'Run `node scripts/fetch_ner_model.mjs` or select local files from your device.',
  );
}

async function initSessionFromBuffers(
  modelBytes: Uint8Array,
  vocabText: string,
  configJson: string,
  label: string,
  source: 'self_origin' | 'local_files',
): Promise<NerModelInfo> {
  configureLocalOrtRuntime();

  const tokenizer = WordPieceTokenizer.fromText(vocabText);
  const parsedConfig = JSON.parse(configJson) as Record<string, unknown>;
  const id2label = parseId2Label(parsedConfig);
  const numLabels = Object.keys(id2label).length;
  const maxPos =
    typeof parsedConfig.max_position_embeddings === 'number'
      ? Math.min(parsedConfig.max_position_embeddings, 512)
      : 512;

  if (loadedModel) {
    await loadedModel.session.release();
    loadedModel = null;
  }

  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });

  const info: NerModelInfo = {
    label,
    source,
    vocabSize: tokenizer.vocabSize,
    labelCount: numLabels,
  };

  loadedModel = {
    session,
    tokenizer,
    id2label,
    numLabels,
    maxSeqLen: maxPos,
    info,
  };

  return info;
}

async function runNerDetection(text: string, options: NerDetectOptions): Promise<NerDetectResult> {
  if (!loadedModel) {
    throw new Error('No local NER model is currently loaded.');
  }
  if (!text.trim()) {
    return { detections: [], inferenceMs: 0, windowCount: 0 };
  }

  const startMs = performance.now();
  const { session, tokenizer, id2label, numLabels, maxSeqLen } = loadedModel;
  const windows = tokenizer.encodeWindows(text, maxSeqLen, 64);

  const hasTokenTypeIds = session.inputNames.includes('token_type_ids');
  const allCandidates: ScoredEntityCandidate[] = [];

  for (const win of windows) {
    const seqLen = win.tokens.length;
    const feeds: Record<string, ort.Tensor> = {
      input_ids: new ort.Tensor('int64', win.inputIds, [1, seqLen]),
      attention_mask: new ort.Tensor('int64', win.attentionMask, [1, seqLen]),
    };
    if (hasTokenTypeIds) {
      feeds.token_type_ids = new ort.Tensor('int64', win.tokenTypeIds, [1, seqLen]);
    }

    const outputs = await session.run(feeds);
    const outputTensor = outputs[session.outputNames[0]];
    const logits = outputTensor.data as Float32Array;
    const inferredLabels =
      outputTensor.dims.length === 3 ? Number(outputTensor.dims[2]) : numLabels;

    const decoded = decodeBioLogits(text, win, logits, inferredLabels, id2label, {
      minConfidence: options.minConfidence,
      categories: options.categories,
      detectorId: 'ner.onnx',
    });
    allCandidates.push(...decoded);
  }

  const detections = mergeWindowDetections(allCandidates);
  const inferenceMs = Math.round(performance.now() - startMs);

  return {
    detections,
    inferenceMs,
    windowCount: windows.length,
  };
}

async function handleRequest(req: NerWorkerRequest): Promise<unknown> {
  switch (req.type) {
    case 'loadFromSelfOrigin': {
      const base = assertRelativeSameOriginPath(req.basePath);
      const { response: configRes } = await fetchFirstAvailable([`${base}/config.json`]);
      const { response: vocabRes } = await fetchFirstAvailable([
        `${base}/vocab.txt`,
        `${base}/tokenizer.json`,
      ]);
      const { url: modelUrl, response: modelRes } = await fetchFirstAvailable([
        `${base}/model_quantized.onnx`,
        `${base}/model.onnx`,
      ]);

      const [configJson, vocabText, modelBuf] = await Promise.all([
        configRes.text(),
        vocabRes.text(),
        modelRes.arrayBuffer(),
      ]);

      const label = modelUrl.split('/').pop() ?? 'model_quantized.onnx';
      return initSessionFromBuffers(
        new Uint8Array(modelBuf),
        vocabText,
        configJson,
        label,
        'self_origin',
      );
    }
    case 'loadFromLocalFiles':
      return initSessionFromBuffers(
        new Uint8Array(req.modelBytes),
        req.vocabText,
        req.configJson,
        req.modelLabel,
        'local_files',
      );
    case 'detect':
      return runNerDetection(req.text, req.options);
    case 'unload': {
      if (loadedModel) {
        await loadedModel.session.release();
        loadedModel = null;
      }
      return { unloaded: true };
    }
  }
}

self.onmessage = async (event: MessageEvent<NerWorkerRequest>) => {
  const req = event.data;
  try {
    const payload = await handleRequest(req);
    const response: NerWorkerResponse = { id: req.id, ok: true, payload };
    self.postMessage(response);
  } catch (err) {
    const message =
      typeof err === 'string'
        ? err
        : err instanceof Error
          ? err.message
          : 'Local ONNX NER worker error';
    const response: NerWorkerResponse = { id: req.id, ok: false, error: message };
    self.postMessage(response);
  }
};
