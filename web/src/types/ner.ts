import type { NerCategoryFilter } from '../ner/bioDecoder';
import type { ExternalDetectionInput } from './piiwash';

export type NerLifecycleState = 'idle' | 'loading' | 'ready' | 'error';

export interface NerModelInfo {
  label: string;
  source: 'self_origin' | 'local_files';
  vocabSize: number;
  labelCount: number;
}

export interface NerDetectOptions {
  minConfidence: number;
  categories: NerCategoryFilter;
}

export interface NerDetectResult {
  detections: ExternalDetectionInput[];
  inferenceMs: number;
  windowCount: number;
}

export type NerWorkerRequestBody =
  | { type: 'loadFromSelfOrigin'; basePath: string }
  | {
      type: 'loadFromLocalFiles';
      modelBytes: ArrayBuffer;
      vocabText: string;
      configJson: string;
      modelLabel: string;
    }
  | { type: 'detect'; text: string; options: NerDetectOptions }
  | { type: 'unload' };

export type NerWorkerRequest = NerWorkerRequestBody & { id: number };

export type NerWorkerResponse =
  | { id: number; ok: true; payload: unknown }
  | { id: number; ok: false; error: string };
