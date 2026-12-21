import { useRef, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { UsePiiWashEngineResult } from '../hooks/usePiiWashEngine';
import type { WasmRehydrateResult } from '../types/piiwash';
import { downloadTextFile } from '../utils/files';

interface RehydrateWorkspaceProps {
  engine: UsePiiWashEngineResult;
}

export function RehydrateWorkspace({ engine }: RehydrateWorkspaceProps) {
  const { t } = useI18n();
  const [tokenizedInput, setTokenizedInput] = useState('');
  const [report, setReport] = useState<WasmRehydrateResult | null>(null);
  const [rehydrateError, setRehydrateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Encrypted session export state
  const [exportPass, setExportPass] = useState('');
  const [exportConfirm, setExportConfirm] = useState('');
  const [exportFeedback, setExportFeedback] = useState<{
    kind: 'error' | 'success';
    message: string;
  } | null>(null);

  // Encrypted session import state
  const [importFileText, setImportFileText] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importPass, setImportPass] = useState('');
  const [importFeedback, setImportFeedback] = useState<{
    kind: 'error' | 'success';
    message: string;
  } | null>(null);

  const importFileRef = useRef<HTMLInputElement | null>(null);

  const hasSession = engine.status?.hasSession ?? false;

  const handleRehydrate = async () => {
    if (!tokenizedInput.trim()) {
      setRehydrateError(t.rehydrate.errEmptyInput);
      return;
    }
    setRehydrateError(null);
    setCopied(false);
    try {
      const res = await engine.rehydrate(tokenizedInput);
      setReport(res);
    } catch (err) {
      setRehydrateError(err instanceof Error ? err.message : t.rehydrate.errRehydrateFailed);
    }
  };

  const handleExportEncrypted = async (event: React.FormEvent) => {
    event.preventDefault();
    setExportFeedback(null);
    if (!exportPass) {
      setExportFeedback({ kind: 'error', message: t.rehydrate.errNoExportPass });
      return;
    }
    if (exportPass !== exportConfirm) {
      setExportFeedback({ kind: 'error', message: t.rehydrate.errPassMismatch });
      return;
    }
    try {
      const envelope = await engine.exportEncryptedSession(exportPass);
      downloadTextFile('session.piiwash.enc', envelope, 'application/json;charset=utf-8');
      setExportPass('');
      setExportConfirm('');
      setExportFeedback({ kind: 'success', message: t.rehydrate.exportSuccess });
    } catch (err) {
      setExportFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : t.rehydrate.errExportFailed,
      });
    }
  };

  const handleImportEncrypted = async (event: React.FormEvent) => {
    event.preventDefault();
    setImportFeedback(null);
    if (!importFileText) {
      setImportFeedback({ kind: 'error', message: t.rehydrate.errNoImportFile });
      return;
    }
    if (!importPass) {
      setImportFeedback({ kind: 'error', message: t.rehydrate.errNoImportPass });
      return;
    }
    try {
      const nextStatus = await engine.importEncryptedSession(importFileText, importPass);
      setImportPass('');
      setImportFeedback({
        kind: 'success',
        message: t.rehydrate.importSuccess(nextStatus.sessionEntryCount),
      });
    } catch (err) {
      setImportFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : t.rehydrate.errImportFailed,
      });
    }
  };

  const handleCopyRestored = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setRehydrateError(t.rehydrate.errClipboard);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      {/* Encrypted session vault strip */}
      <section
        aria-label={t.rehydrate.vaultSectionAria}
        className="border-b border-[#D8E0EB] bg-white"
      >
        <div className="mx-auto grid max-w-7xl gap-6 px-5 py-4 sm:px-8 lg:grid-cols-2">
          {/* Export */}
          <form onSubmit={(e) => void handleExportEncrypted(e)} className="space-y-2">
            <h2 className="text-xs font-semibold text-[#132238]">{t.rehydrate.exportHeading}</h2>
            <p className="text-xs text-[#52627A]">{t.rehydrate.exportHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                autoComplete="new-password"
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                placeholder={t.rehydrate.passphrasePlaceholder}
                aria-label={t.rehydrate.passphraseAria}
                disabled={!hasSession || engine.isBusy}
                className="w-40 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs disabled:bg-[#F5F7FA]"
              />
              <input
                type="password"
                autoComplete="new-password"
                value={exportConfirm}
                onChange={(e) => setExportConfirm(e.target.value)}
                placeholder={t.rehydrate.confirmPlaceholder}
                aria-label={t.rehydrate.confirmAria}
                disabled={!hasSession || engine.isBusy}
                className="w-40 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs disabled:bg-[#F5F7FA]"
              />
              <button
                type="submit"
                disabled={!hasSession || engine.isBusy}
                className="rounded border border-[#132238] bg-[#132238] px-3 py-1.5 text-xs font-medium text-white hover:border-[#1B56B8] hover:bg-[#1B56B8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {t.rehydrate.encryptAndDownload}
              </button>
            </div>
            {exportFeedback && (
              <p
                role={exportFeedback.kind === 'error' ? 'alert' : 'status'}
                aria-live={exportFeedback.kind === 'error' ? undefined : 'polite'}
                className={`text-xs ${
                  exportFeedback.kind === 'error' ? 'text-[#B42318]' : 'text-[#1B56B8]'
                }`}
              >
                {exportFeedback.message}
              </p>
            )}
          </form>

          {/* Import */}
          <form
            onSubmit={(e) => void handleImportEncrypted(e)}
            className="space-y-2 lg:border-l lg:border-[#D8E0EB] lg:pl-6"
          >
            <h2 className="text-xs font-semibold text-[#132238]">{t.rehydrate.importHeading}</h2>
            <p className="text-xs text-[#52627A]">{t.rehydrate.importHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={importFileRef}
                type="file"
                accept=".enc,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    file
                      .text()
                      .then((text) => {
                        setImportFileName(file.name);
                        setImportFileText(text);
                        setImportFeedback(null);
                      })
                      .catch(() => {
                        setImportFileName(null);
                        setImportFileText(null);
                        setImportFeedback({ kind: 'error', message: t.rehydrate.errImportFailed });
                      });
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238]"
              >
                {importFileName ? importFileName : t.rehydrate.selectEncBtn}
              </button>
              <input
                type="password"
                autoComplete="off"
                value={importPass}
                onChange={(e) => setImportPass(e.target.value)}
                placeholder={t.rehydrate.importPassPlaceholder}
                aria-label={t.rehydrate.importPassAria}
                disabled={engine.isBusy}
                className="w-44 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={!importFileText || !importPass || engine.isBusy}
                className="rounded bg-[#1B56B8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#154596] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {t.rehydrate.decryptSessionBtn}
              </button>
            </div>
            {importFeedback && (
              <p
                role={importFeedback.kind === 'error' ? 'alert' : 'status'}
                aria-live={importFeedback.kind === 'error' ? undefined : 'polite'}
                className={`text-xs ${
                  importFeedback.kind === 'error' ? 'text-[#B42318]' : 'text-[#1B56B8]'
                }`}
              >
                {importFeedback.message}
              </p>
            )}
          </form>
        </div>
      </section>

      {/* Main two-column rehydration desk */}
      <div className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 divide-y divide-[#D8E0EB] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <section
          aria-label={t.rehydrate.inputSectionAria}
          className="flex flex-col gap-4 px-5 py-5 sm:px-8"
        >
          <div>
            <h2 className="text-sm font-semibold text-[#132238]">{t.rehydrate.inputHeading}</h2>
            <p className="text-xs text-[#52627A]">{t.rehydrate.inputHint}</p>
          </div>

          <textarea
            aria-label={t.rehydrate.inputAria}
            value={tokenizedInput}
            onChange={(e) => {
              setTokenizedInput(e.target.value);
              setRehydrateError(null);
            }}
            placeholder={t.rehydrate.inputPlaceholder}
            rows={11}
            className="doc-surface min-h-64 w-full resize-y rounded border border-[#D8E0EB] bg-white p-4 text-[13px] leading-relaxed text-[#132238] placeholder:text-[#52627A]/70 focus:border-[#1B56B8]"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => void handleRehydrate()}
              disabled={!hasSession || engine.isBusy || !tokenizedInput.trim()}
              className="rounded bg-[#1B56B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#154596] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {t.rehydrate.rehydrateBtn}
            </button>

            {!hasSession && (
              <span className="text-xs text-[#52627A]">{t.rehydrate.noSessionHint}</span>
            )}
          </div>

          {rehydrateError && (
            <div
              role="alert"
              className="rounded border border-[#B42318]/40 bg-[#B42318]/5 px-3 py-2 text-xs text-[#B42318]"
            >
              {rehydrateError}
            </div>
          )}
        </section>

        <section
          aria-label={t.rehydrate.outputSectionAria}
          className="flex flex-col gap-4 px-5 py-5 sm:px-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#132238]">{t.rehydrate.outputHeading}</h2>
              <p className="text-xs text-[#52627A]">{t.rehydrate.outputHint}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyRestored()}
                disabled={!report}
                className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#1B56B8] hover:text-[#1B56B8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {copied ? t.rehydrate.textCopied : t.rehydrate.copyRestored}
              </button>
              <button
                type="button"
                onClick={() => report && downloadTextFile(t.rehydrate.downloadFilename, report.text)}
                disabled={!report}
                className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {t.rehydrate.downloadText}
              </button>
            </div>
          </div>

          <pre
            aria-label={t.rehydrate.outputAria}
            translate="no"
            className="font-doc min-h-64 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded border border-[#D8E0EB] bg-white p-4 text-[13px] leading-relaxed text-[#132238]"
          >
            {report ? (
              report.text
            ) : (
              <span className="font-sans text-xs text-[#52627A]">
                {t.rehydrate.outputPlaceholder}
              </span>
            )}
          </pre>

          {report && (
            <div className="space-y-2 rounded border border-[#D8E0EB] bg-white p-4 text-xs">
              <p className="font-semibold text-[#132238]">
                {t.rehydrate.restoredCount(report.replaced_count)}
              </p>
              {report.unknown_tokens.length > 0 && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded border border-[#B42318]/30 bg-[#B42318]/5 px-3 py-2 text-[#7A1811]"
                >
                  <strong>{t.rehydrate.unknownTokensLabel}</strong>{' '}
                  <span className="font-doc">{report.unknown_tokens.join(', ')}</span>
                </div>
              )}
              {report.unused_session_tokens.length > 0 && (
                <p className="text-[#52627A]">
                  <strong>{t.rehydrate.unusedTokensLabel}</strong>{' '}
                  <span className="font-doc">{report.unused_session_tokens.join(', ')}</span>
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
