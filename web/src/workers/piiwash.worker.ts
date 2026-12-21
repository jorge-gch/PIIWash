/// <reference lib="webworker" />

import initWasm, {
  PiiWashSession,
  core_version,
  export_rule_pack,
  parse_rule_pack,
} from '../wasm/pkg/piiwash_wasm';
import type {
  EngineStatus,
  WasmDetection,
  WasmRehydrateResult,
  WasmRulePackResult,
  WasmTransformResult,
  WorkerRequest,
  WorkerResponse,
} from '../types/piiwash';

let initPromise: Promise<void> | null = null;
let session: PiiWashSession | null = null;

async function ensureInitialized(): Promise<PiiWashSession> {
  if (!initPromise) {
    initPromise = initWasm()
      .then(() => undefined)
      .catch((err: unknown) => {
        initPromise = null;
        throw err;
      });
  }
  await initPromise;
  if (!session) {
    session = new PiiWashSession();
  }
  return session;
}

async function handleRequest(req: WorkerRequest): Promise<unknown> {
  const active = await ensureInitialized();

  switch (req.type) {
    case 'init': {
      const status: EngineStatus = {
        version: core_version(),
        hasSession: active.has_active_session(),
        sessionEntryCount: active.session_entry_count(),
      };
      return status;
    }
    case 'analyze':
      return active.analyze(req.text, req.config) as WasmDetection[];
    case 'analyzeWithExternal':
      return active.analyze_with_external(req.text, req.config, req.external) as WasmDetection[];
    case 'applyReviewed':
      return active.apply_reviewed(
        req.text,
        req.approved,
        req.mode,
        req.locale,
      ) as WasmTransformResult;
    case 'processFormat':
      return active.process_format(
        req.text,
        req.format,
        req.options,
        req.config,
        req.mode,
      ) as WasmTransformResult;
    case 'rehydrate':
      return active.rehydrate(req.text) as WasmRehydrateResult;
    case 'exportEncryptedSession':
      return active.export_encrypted_session(req.passphrase);
    case 'importEncryptedSession': {
      const count = active.import_encrypted_session(req.envelopeJson, req.passphrase);
      const status: EngineStatus = {
        version: core_version(),
        hasSession: active.has_active_session(),
        sessionEntryCount: count,
      };
      return status;
    }
    case 'clearSession': {
      active.clear_session();
      const status: EngineStatus = {
        version: core_version(),
        hasSession: false,
        sessionEntryCount: 0,
      };
      return status;
    }
    case 'parseRulePack':
      return parse_rule_pack(req.json, req.baseConfig) as WasmRulePackResult;
    case 'exportRulePack':
      return export_rule_pack(req.name, req.description ?? undefined, req.config);
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const payload = await handleRequest(req);
    const response: WorkerResponse = { id: req.id, ok: true, payload };
    self.postMessage(response);
  } catch (err) {
    const message = typeof err === 'string' ? err : err instanceof Error ? err.message : 'WASM error';
    const response: WorkerResponse = { id: req.id, ok: false, error: message };
    self.postMessage(response);
  }
};
