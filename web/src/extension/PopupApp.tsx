import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_DETECTOR_CONFIG,
  DEFAULT_FORMAT_OPTIONS,
  type DetectorConfig,
  type EngineStatus,
  type TokenLocale,
  type TransformMode,
} from '../types/piiwash';
import { detectInitialLocale } from '../i18n/translations';
import { downloadTextFile } from '../utils/files';
import { ExtensionWasmEngine, type PopupEngineApi } from './wasmEngine';

interface PopupStrings {
  subtitle: (version: string) => string;
  loading: string;
  tabWash: string;
  tabRehydrate: string;
  modeReversible: string;
  modeIrreversible: string;
  inputLabel: string;
  inputPlaceholder: string;
  quickTermPlaceholder: string;
  addTermBtn: string;
  importPackBtn: string;
  packApplied: (name: string, count: number) => string;
  washBtn: string;
  redactBtn: string;
  outputLabel: string;
  copyBtn: string;
  copiedBtn: string;
  replacementsSummary: (replacements: number, unique: number) => string;
  sessionNote: (count: number) => string;
  noSessionNote: string;
  clearSessionBtn: string;
  vaultHeading: string;
  passphrasePlaceholder: string;
  exportEncBtn: string;
  importEncBtn: string;
  encExported: string;
  encImported: (count: number) => string;
  rehydrateInputLabel: string;
  rehydratePlaceholder: string;
  rehydrateBtn: string;
  restoredLabel: string;
  restoredCount: (n: number) => string;
  unknownTokens: (list: string) => string;
  ephemeralWarning: string;
  errEmpty: string;
  errPassphrase: string;
}

const POPUP_COPY: Record<TokenLocale, PopupStrings> = {
  es: {
    subtitle: (v) => `WASM local v${v} (cero red)`,
    loading: 'Cargando motor WASM...',
    tabWash: 'Anonimizar',
    tabRehydrate: 'Rehidratar',
    modeReversible: 'Reversible',
    modeIrreversible: 'Irreversible',
    inputLabel: 'Texto a proteger antes de pegar en una IA',
    inputPlaceholder: 'Pega el texto aquí... No sale de tu navegador.',
    quickTermPlaceholder: 'Término exacto (ej. Juan Pérez)',
    addTermBtn: 'Añadir',
    importPackBtn: 'Cargar reglas (.json)',
    packApplied: (name, count) => `Paquete "${name}" (${count} reglas).`,
    washBtn: 'Seudonimizar',
    redactBtn: 'Redactar irreversible',
    outputLabel: 'Texto protegido',
    copyBtn: 'Copiar',
    copiedBtn: 'Copiado',
    replacementsSummary: (r, u) => `${r} reemplazos (${u} entidades únicas)`,
    sessionNote: (n) => `Sesión en memoria: ${n}`,
    noSessionNote: 'Sin mapa en memoria',
    clearSessionBtn: 'Limpiar',
    vaultHeading: 'Mapa cifrado (.piiwash.enc)',
    passphrasePlaceholder: 'Contraseña local para .piiwash.enc',
    exportEncBtn: 'Exportar .enc',
    importEncBtn: 'Importar .enc',
    encExported: 'Mapa cifrado descargado localmente.',
    encImported: (n) => `Sesión restaurada (${n} entidades).`,
    rehydrateInputLabel: 'Respuesta del LLM con tokens',
    rehydratePlaceholder: 'Pega aquí la respuesta con [CORREO_1], [PERSONA_1]...',
    rehydrateBtn: 'Rehidratar',
    restoredLabel: 'Texto restaurado',
    restoredCount: (n) => `Tokens restaurados: ${n}`,
    unknownTokens: (list) => `Desconocidos: ${list}`,
    ephemeralWarning:
      'El popup limpia la memoria al cerrarse. Exporta .piiwash.enc si necesitas rehidratar más tarde.',
    errEmpty: 'Ingresa contenido primero.',
    errPassphrase: 'Ingresa una contraseña para cifrar o descifrar.',
  },
  en: {
    subtitle: (v) => `Local WASM v${v} (zero-network)`,
    loading: 'Loading WASM engine...',
    tabWash: 'Anonymize',
    tabRehydrate: 'Rehydrate',
    modeReversible: 'Reversible',
    modeIrreversible: 'Irreversible',
    inputLabel: 'Text to protect before pasting into an AI tool',
    inputPlaceholder: 'Paste text here... It never leaves your browser.',
    quickTermPlaceholder: 'Exact term (e.g. Jane Doe)',
    addTermBtn: 'Add',
    importPackBtn: 'Load rules (.json)',
    packApplied: (name, count) => `Pack "${name}" (${count} rules).`,
    washBtn: 'Pseudonymize',
    redactBtn: 'Redact permanently',
    outputLabel: 'Protected output',
    copyBtn: 'Copy',
    copiedBtn: 'Copied',
    replacementsSummary: (r, u) => `${r} replacements (${u} unique entities)`,
    sessionNote: (n) => `In-memory session: ${n}`,
    noSessionNote: 'No active session',
    clearSessionBtn: 'Clear',
    vaultHeading: 'Encrypted session map (.piiwash.enc)',
    passphrasePlaceholder: 'Local passphrase for .piiwash.enc',
    exportEncBtn: 'Export .enc',
    importEncBtn: 'Import .enc',
    encExported: 'Encrypted map downloaded locally.',
    encImported: (n) => `Session restored (${n} entities).`,
    rehydrateInputLabel: 'LLM reply containing tokens',
    rehydratePlaceholder: 'Paste reply containing [EMAIL_1], [PERSON_1]...',
    rehydrateBtn: 'Rehydrate',
    restoredLabel: 'Restored output',
    restoredCount: (n) => `Restored tokens: ${n}`,
    unknownTokens: (list) => `Unknown: ${list}`,
    ephemeralWarning:
      'Closing the popup clears RAM. Export .piiwash.enc if you need to rehydrate later.',
    errEmpty: 'Enter text first.',
    errPassphrase: 'Enter a passphrase to encrypt or decrypt.',
  },
};

export interface PopupAppProps {
  engineClient?: PopupEngineApi;
  initialLocale?: TokenLocale;
}

export function PopupApp({ engineClient, initialLocale }: PopupAppProps) {
  const engineRef = useRef<PopupEngineApi>(engineClient ?? new ExtensionWasmEngine());
  const [locale, setLocale] = useState<TokenLocale>(() => initialLocale ?? detectInitialLocale());
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [tab, setTab] = useState<'wash' | 'rehydrate'>('wash');
  const [modeKind, setModeKind] = useState<'reversible' | 'irreversible'>('reversible');
  const [config, setConfig] = useState<DetectorConfig>(DEFAULT_DETECTOR_CONFIG);

  const [inputText, setInputText] = useState('');
  const [quickTerm, setQuickTerm] = useState('');
  const [washedText, setWashedText] = useState('');
  const [statsText, setStatsText] = useState<string | null>(null);

  const [rehydrateInput, setRehydrateInput] = useState('');
  const [restoredText, setRestoredText] = useState('');
  const [rehydrateMeta, setRehydrateMeta] = useState<string | null>(null);

  const [passphrase, setPassphrase] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'wash' | 'rehydrate' | null>(null);

  const packFileRef = useRef<HTMLInputElement | null>(null);
  const encFileRef = useRef<HTMLInputElement | null>(null);

  const copy = POPUP_COPY[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    let active = true;
    engineRef.current
      .init()
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const effectiveConfig: DetectorConfig = { ...config, token_locale: locale };

  const handleAddTerm = (e: React.FormEvent) => {
    e.preventDefault();
    const term = quickTerm.trim();
    if (!term) return;
    setConfig((prev) => ({
      ...prev,
      custom_rules: [
        ...prev.custom_rules,
        {
          kind: 'literal',
          name: `term_${prev.custom_rules.length + 1}`,
          entity_type: 'person',
          term,
          case_sensitive: false,
        },
      ],
    }));
    setQuickTerm('');
  };

  const handleLoadRulePack = async (file: File) => {
    setError(null);
    setNotice(null);
    try {
      const json = await file.text();
      const parsed = await engineRef.current.parseRulePack(json, effectiveConfig);
      setConfig(parsed.config);
      setNotice(copy.packApplied(parsed.name, parsed.pack_rule_count));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleWash = async () => {
    setError(null);
    setNotice(null);
    if (!inputText.trim()) {
      setError(copy.errEmpty);
      return;
    }
    const mode: TransformMode =
      modeKind === 'reversible'
        ? { mode: 'reversible' }
        : { mode: 'irreversible', style: 'category_tag' };
    try {
      const res = await engineRef.current.processFormat(
        inputText,
        'plain',
        DEFAULT_FORMAT_OPTIONS,
        effectiveConfig,
        mode,
      );
      setWashedText(res.text);
      setStatsText(
        copy.replacementsSummary(res.stats.total_replacements, res.stats.unique_entities),
      );
      setStatus((prev) => ({
        version: prev?.version ?? '0.1.0',
        hasSession: res.has_session,
        sessionEntryCount: res.session_entry_count,
      }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRehydrate = async () => {
    setError(null);
    setNotice(null);
    if (!rehydrateInput.trim()) {
      setError(copy.errEmpty);
      return;
    }
    try {
      const res = await engineRef.current.rehydrate(rehydrateInput);
      setRestoredText(res.text);
      const unknown =
        res.unknown_tokens.length > 0
          ? ` — ${copy.unknownTokens(res.unknown_tokens.join(', '))}`
          : '';
      setRehydrateMeta(`${copy.restoredCount(res.replaced_count)}${unknown}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportEnc = async () => {
    setError(null);
    setNotice(null);
    if (!passphrase) {
      setError(copy.errPassphrase);
      return;
    }
    try {
      const envelope = await engineRef.current.exportEncryptedSession(passphrase);
      downloadTextFile('session.piiwash.enc', envelope, 'application/json;charset=utf-8');
      setPassphrase('');
      setNotice(copy.encExported);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportEnc = async (file: File) => {
    setError(null);
    setNotice(null);
    if (!passphrase) {
      setError(copy.errPassphrase);
      return;
    }
    try {
      const envelope = await file.text();
      const next = await engineRef.current.importEncryptedSession(envelope, passphrase);
      setStatus(next);
      setPassphrase('');
      setNotice(copy.encImported(next.sessionEntryCount));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearSession = async () => {
    const next = await engineRef.current.clearSession();
    setStatus(next);
    setNotice(null);
    setError(null);
  };

  const handleCopy = async (text: string, key: 'wash' | 'rehydrate') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      setError('Clipboard blocked by browser.');
    }
  };

  return (
    <div className="flex w-[440px] flex-col bg-[#F5F7FA] text-[#132238]">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-[#D8E0EB] bg-white px-4 py-2.5">
        <div>
          <h1 className="text-sm font-semibold leading-tight tracking-tight text-[#132238]">
            PIIWash
          </h1>
          <p className="text-[11px] text-[#52627A]">
            {status ? copy.subtitle(status.version) : copy.loading}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Language"
            className="inline-flex rounded border border-[#D8E0EB] bg-[#F5F7FA] p-0.5"
          >
            {(['es', 'en'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                aria-pressed={locale === lang}
                onClick={() => setLocale(lang)}
                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  locale === lang ? 'bg-white text-[#132238] shadow-xs' : 'text-[#52627A]'
                }`}
              >
                {lang.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Tabs + Session bar */}
      <div className="flex items-center justify-between border-b border-[#D8E0EB] bg-white px-4 py-2">
        <div role="tablist" className="flex gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'wash'}
            onClick={() => setTab('wash')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              tab === 'wash' ? 'bg-[#132238] text-white' : 'text-[#52627A] hover:bg-[#F5F7FA]'
            }`}
          >
            {copy.tabWash}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rehydrate'}
            onClick={() => setTab('rehydrate')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              tab === 'rehydrate' ? 'bg-[#132238] text-white' : 'text-[#52627A] hover:bg-[#F5F7FA]'
            }`}
          >
            {copy.tabRehydrate}
            {status?.hasSession ? ` (${status.sessionEntryCount})` : ''}
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-[#52627A]">
          <span>
            {status?.hasSession ? copy.sessionNote(status.sessionEntryCount) : copy.noSessionNote}
          </span>
          {status?.hasSession && (
            <button
              type="button"
              onClick={() => void handleClearSession()}
              className="rounded border border-[#B42318]/40 px-1.5 py-0.5 text-[10px] font-medium text-[#B42318] hover:bg-[#B42318] hover:text-white"
            >
              {copy.clearSessionBtn}
            </button>
          )}
        </div>
      </div>

      {/* Main content */}
      <main className="space-y-3 p-4">
        {tab === 'wash' ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded border border-[#D8E0EB] bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  aria-pressed={modeKind === 'reversible'}
                  onClick={() => setModeKind('reversible')}
                  className={`rounded px-2 py-0.5 font-medium ${
                    modeKind === 'reversible' ? 'bg-[#1B56B8] text-white' : 'text-[#52627A]'
                  }`}
                >
                  {copy.modeReversible}
                </button>
                <button
                  type="button"
                  aria-pressed={modeKind === 'irreversible'}
                  onClick={() => setModeKind('irreversible')}
                  className={`rounded px-2 py-0.5 font-medium ${
                    modeKind === 'irreversible' ? 'bg-[#B42318] text-white' : 'text-[#52627A]'
                  }`}
                >
                  {copy.modeIrreversible}
                </button>
              </div>

              <button
                type="button"
                onClick={() => packFileRef.current?.click()}
                className="rounded border border-[#D8E0EB] bg-white px-2 py-1 text-[11px] font-medium text-[#132238] hover:border-[#1B56B8]"
              >
                {copy.importPackBtn}
              </button>
              <input
                ref={packFileRef}
                type="file"
                accept=".json,.piiwash-rules.json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    void handleLoadRulePack(f);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            <textarea
              aria-label={copy.inputLabel}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={copy.inputPlaceholder}
              rows={5}
              className="font-doc w-full resize-y rounded border border-[#D8E0EB] bg-white p-2.5 text-xs text-[#132238] focus:border-[#1B56B8]"
            />

            <form onSubmit={handleAddTerm} className="flex gap-1.5">
              <input
                type="text"
                value={quickTerm}
                onChange={(e) => setQuickTerm(e.target.value)}
                placeholder={copy.quickTermPlaceholder}
                className="flex-1 rounded border border-[#D8E0EB] bg-white px-2 py-1 text-xs"
              />
              <button
                type="submit"
                className="rounded border border-[#D8E0EB] bg-white px-2.5 py-1 text-xs font-medium text-[#132238] hover:border-[#132238]"
              >
                {copy.addTermBtn}
              </button>
              <button
                type="button"
                disabled={!status}
                onClick={() => void handleWash()}
                className={`rounded px-3 py-1 text-xs font-medium text-white disabled:opacity-50 ${
                  modeKind === 'irreversible'
                    ? 'bg-[#B42318] hover:bg-[#911b12]'
                    : 'bg-[#1B56B8] hover:bg-[#154596]'
                }`}
              >
                {modeKind === 'irreversible' ? copy.redactBtn : copy.washBtn}
              </button>
            </form>

            {washedText && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#132238]">{copy.outputLabel}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(washedText, 'wash')}
                    className="rounded border border-[#D8E0EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#132238] hover:border-[#1B56B8]"
                  >
                    {copiedKey === 'wash' ? copy.copiedBtn : copy.copyBtn}
                  </button>
                </div>
                <pre
                  aria-label={copy.outputLabel}
                  className="font-doc max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-[#D8E0EB] bg-white p-2.5 text-xs text-[#132238]"
                >
                  {washedText}
                </pre>
                {statsText && <p className="text-[11px] text-[#52627A]">{statsText}</p>}
              </div>
            )}
          </>
        ) : (
          <>
            <textarea
              aria-label={copy.rehydrateInputLabel}
              value={rehydrateInput}
              onChange={(e) => setRehydrateInput(e.target.value)}
              placeholder={copy.rehydratePlaceholder}
              rows={5}
              className="font-doc w-full resize-y rounded border border-[#D8E0EB] bg-white p-2.5 text-xs text-[#132238] focus:border-[#1B56B8]"
            />
            <button
              type="button"
              disabled={!status?.hasSession}
              onClick={() => void handleRehydrate()}
              className="w-full rounded bg-[#1B56B8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#154596] disabled:opacity-45"
            >
              {copy.rehydrateBtn}
            </button>

            {restoredText && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#132238]">{copy.restoredLabel}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(restoredText, 'rehydrate')}
                    className="rounded border border-[#D8E0EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#132238] hover:border-[#1B56B8]"
                  >
                    {copiedKey === 'rehydrate' ? copy.copiedBtn : copy.copyBtn}
                  </button>
                </div>
                <pre
                  aria-label={copy.restoredLabel}
                  className="font-doc max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-[#D8E0EB] bg-white p-2.5 text-xs text-[#132238]"
                >
                  {restoredText}
                </pre>
                {rehydrateMeta && <p className="text-[11px] text-[#52627A]">{rehydrateMeta}</p>}
              </div>
            )}
          </>
        )}

        {/* Encrypted session portability (.piiwash.enc) */}
        <section className="space-y-1.5 border-t border-[#D8E0EB] pt-2.5">
          <h2 className="text-[11px] font-semibold text-[#132238]">{copy.vaultHeading}</h2>
          <div className="flex gap-1.5">
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={copy.passphrasePlaceholder}
              className="min-w-0 flex-1 rounded border border-[#D8E0EB] bg-white px-2 py-1 text-xs"
            />
            <button
              type="button"
              disabled={!status?.hasSession}
              onClick={() => void handleExportEnc()}
              className="rounded border border-[#D8E0EB] bg-white px-2 py-1 text-[11px] font-medium text-[#132238] disabled:opacity-45"
            >
              {copy.exportEncBtn}
            </button>
            <button
              type="button"
              onClick={() => encFileRef.current?.click()}
              className="rounded border border-[#D8E0EB] bg-white px-2 py-1 text-[11px] font-medium text-[#132238]"
            >
              {copy.importEncBtn}
            </button>
            <input
              ref={encFileRef}
              type="file"
              accept=".enc,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void handleImportEnc(f);
                  e.target.value = '';
                }
              }}
            />
          </div>
          <p className="text-[11px] leading-snug text-[#52627A]">{copy.ephemeralWarning}</p>
        </section>

        {notice && <p className="text-xs text-[#1B56B8]">{notice}</p>}
        {error && (
          <p role="alert" className="text-xs text-[#B42318]">
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
