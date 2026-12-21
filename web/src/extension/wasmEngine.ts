import initWasm, {
  PiiWashSession,
  core_version,
  parse_rule_pack,
} from '../wasm/pkg/piiwash_wasm';
import type {
  DetectorConfig,
  EngineStatus,
  FormatOptions,
  InputFormat,
  TransformMode,
  WasmRehydrateResult,
  WasmRulePackResult,
  WasmTransformResult,
} from '../types/piiwash';

export interface PopupEngineApi {
  init: () => Promise<EngineStatus>;
  processFormat: (
    text: string,
    format: InputFormat,
    options: FormatOptions,
    config: DetectorConfig,
    mode: TransformMode,
  ) => Promise<WasmTransformResult>;
  rehydrate: (text: string) => Promise<WasmRehydrateResult>;
  parseRulePack: (json: string, baseConfig: DetectorConfig) => Promise<WasmRulePackResult>;
  exportEncryptedSession: (passphrase: string) => Promise<string>;
  importEncryptedSession: (envelopeJson: string, passphrase: string) => Promise<EngineStatus>;
  clearSession: () => Promise<EngineStatus>;
  dispose?: () => void;
}

/**
 * Direct in-memory WebAssembly engine adapter for the MV3 extension popup.
 * Keeps all reversible mappings exclusively in WASM linear memory (never writes to
 * `chrome.storage`, `localStorage`, or network endpoints).
 */
export class ExtensionWasmEngine implements PopupEngineApi {
  private initPromise: Promise<void> | null = null;
  private session: PiiWashSession | null = null;

  private async ensureSession(): Promise<PiiWashSession> {
    if (!this.initPromise) {
      this.initPromise = initWasm()
        .then(() => undefined)
        .catch((err: unknown) => {
          this.initPromise = null;
          throw err;
        });
    }
    await this.initPromise;
    if (!this.session) {
      this.session = new PiiWashSession();
    }
    return this.session;
  }

  async init(): Promise<EngineStatus> {
    const active = await this.ensureSession();
    return {
      version: core_version(),
      hasSession: active.has_active_session(),
      sessionEntryCount: active.session_entry_count(),
    };
  }

  async processFormat(
    text: string,
    format: InputFormat,
    options: FormatOptions,
    config: DetectorConfig,
    mode: TransformMode,
  ): Promise<WasmTransformResult> {
    const active = await this.ensureSession();
    return active.process_format(text, format, options, config, mode) as WasmTransformResult;
  }

  async rehydrate(text: string): Promise<WasmRehydrateResult> {
    const active = await this.ensureSession();
    return active.rehydrate(text) as WasmRehydrateResult;
  }

  async parseRulePack(json: string, baseConfig: DetectorConfig): Promise<WasmRulePackResult> {
    await this.ensureSession();
    return parse_rule_pack(json, baseConfig) as WasmRulePackResult;
  }

  async exportEncryptedSession(passphrase: string): Promise<string> {
    const active = await this.ensureSession();
    return active.export_encrypted_session(passphrase);
  }

  async importEncryptedSession(envelopeJson: string, passphrase: string): Promise<EngineStatus> {
    const active = await this.ensureSession();
    const count = active.import_encrypted_session(envelopeJson, passphrase);
    return {
      version: core_version(),
      hasSession: active.has_active_session(),
      sessionEntryCount: count,
    };
  }

  async clearSession(): Promise<EngineStatus> {
    const active = await this.ensureSession();
    active.clear_session();
    return {
      version: core_version(),
      hasSession: false,
      sessionEntryCount: 0,
    };
  }

  dispose(): void {
    if (this.session) {
      this.session.clear_session();
      this.session.free();
      this.session = null;
    }
  }
}
