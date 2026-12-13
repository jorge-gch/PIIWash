export type InputFormat = 'plain' | 'csv' | 'json' | 'log';

export type TokenLocale = 'es' | 'en';

export type Confidence = 'low' | 'medium' | 'high';

export type EntityType =
  | 'email'
  | 'phone'
  | 'document_id'
  | 'credit_card'
  | 'ip_address'
  | 'person'
  | 'organization'
  | 'location'
  | { custom: string };

export type CustomRule =
  | {
      kind: 'literal';
      name: string;
      entity_type: EntityType;
      term: string;
      case_sensitive?: boolean;
    }
  | {
      kind: 'regex';
      name: string;
      entity_type: EntityType;
      pattern: string;
    };

export interface DetectorConfig {
  email: boolean;
  phone: boolean;
  document_id: boolean;
  credit_card: boolean;
  ip_address: boolean;
  custom_rules: CustomRule[];
  token_locale: TokenLocale;
}

export const DEFAULT_DETECTOR_CONFIG: DetectorConfig = {
  email: true,
  phone: true,
  document_id: true,
  credit_card: true,
  ip_address: true,
  custom_rules: [],
  token_locale: 'es',
};

export interface FormatOptions {
  csv: {
    delimiter: number | null;
    has_headers: boolean;
  };
  json: {
    pretty: boolean;
    anonymize_keys: boolean;
  };
}

export const DEFAULT_FORMAT_OPTIONS: FormatOptions = {
  csv: {
    delimiter: null,
    has_headers: true,
  },
  json: {
    pretty: true,
    anonymize_keys: false,
  },
};

export type IrreversibleStyle = 'category_tag' | 'redacted';

export type TransformMode =
  | { mode: 'reversible' }
  | { mode: 'irreversible'; style: IrreversibleStyle };

export interface WasmDetection {
  id: number;
  entity_type: EntityType;
  category: string;
  start_utf8: number;
  end_utf8: number;
  start_utf16: number;
  end_utf16: number;
  confidence: Confidence;
  detector_id: string;
}

export interface ExternalDetectionInput {
  entity_type: EntityType;
  start_utf16: number;
  end_utf16: number;
  confidence: Confidence;
  detector_id: string;
}

export interface AnonymizationStats {
  total_replacements: number;
  unique_entities: number;
  counts_by_type: Record<string, number>;
}

export interface WasmTransformResult {
  text: string;
  stats: AnonymizationStats;
  warnings: string[];
  has_session: boolean;
  session_entry_count: number;
}

export interface WasmRehydrateResult {
  text: string;
  replaced_count: number;
  unknown_tokens: string[];
  unused_session_tokens: string[];
}

export interface EngineStatus {
  version: string;
  hasSession: boolean;
  sessionEntryCount: number;
}

export interface WasmRulePackResult {
  format: string;
  name: string;
  description: string | null;
  pack_rule_count: number;
  config: DetectorConfig;
}

export type WorkerRequestBody =
  | { type: 'init' }
  | { type: 'analyze'; text: string; config: DetectorConfig }
  | {
      type: 'analyzeWithExternal';
      text: string;
      config: DetectorConfig;
      external: ExternalDetectionInput[];
    }
  | {
      type: 'applyReviewed';
      text: string;
      approved: WasmDetection[];
      mode: TransformMode;
      locale?: TokenLocale;
    }
  | {
      type: 'processFormat';
      text: string;
      format: InputFormat;
      options: FormatOptions;
      config: DetectorConfig;
      mode: TransformMode;
    }
  | { type: 'rehydrate'; text: string }
  | { type: 'exportEncryptedSession'; passphrase: string }
  | { type: 'importEncryptedSession'; envelopeJson: string; passphrase: string }
  | { type: 'clearSession' }
  | { type: 'parseRulePack'; json: string; baseConfig: DetectorConfig }
  | {
      type: 'exportRulePack';
      name: string;
      description?: string;
      config: DetectorConfig;
    };

export type WorkerRequest = WorkerRequestBody & { id: number };

export type WorkerResponse =
  | { id: number; ok: true; payload: unknown }
  | { id: number; ok: false; error: string };
