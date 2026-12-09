import { useRef, useState } from 'react';
import type { UsePiiWashEngineResult } from '../hooks/usePiiWashEngine';
import type { WasmRehydrateResult } from '../types/piiwash';
import { downloadTextFile } from '../utils/files';

interface RehydrateWorkspaceProps {
  engine: UsePiiWashEngineResult;
}

export function RehydrateWorkspace({ engine }: RehydrateWorkspaceProps) {
  const [tokenizedInput, setTokenizedInput] = useState('');
  const [report, setReport] = useState<WasmRehydrateResult | null>(null);
  const [rehydrateError, setRehydrateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Encrypted session export state
  const [exportPass, setExportPass] = useState('');
  const [exportConfirm, setExportConfirm] = useState('');
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  // Encrypted session import state
  const [importFileText, setImportFileText] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importPass, setImportPass] = useState('');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);

  const importFileRef = useRef<HTMLInputElement | null>(null);

  const hasSession = engine.status?.hasSession ?? false;

  const handleRehydrate = async () => {
    if (!tokenizedInput.trim()) {
      setRehydrateError('Pega la respuesta que contiene tokens (ej. [CORREO_1]) para rehidratar.');
      return;
    }
    setRehydrateError(null);
    setCopied(false);
    try {
      const res = await engine.rehydrate(tokenizedInput);
      setReport(res);
    } catch (err) {
      setRehydrateError(
        err instanceof Error ? err.message : 'No se pudo rehidratar el contenido.',
      );
    }
  };

  const handleExportEncrypted = async (event: React.FormEvent) => {
    event.preventDefault();
    setExportFeedback(null);
    if (!exportPass) {
      setExportFeedback('Define una contraseña para cifrar el mapa de sesión.');
      return;
    }
    if (exportPass !== exportConfirm) {
      setExportFeedback('Las contraseñas no coinciden.');
      return;
    }
    try {
      const envelope = await engine.exportEncryptedSession(exportPass);
      downloadTextFile('sesion.piiwash.enc', envelope, 'application/json;charset=utf-8');
      setExportPass('');
      setExportConfirm('');
      setExportFeedback('Mapa cifrado con Argon2id + XChaCha20-Poly1305 descargado localmente.');
    } catch (err) {
      setExportFeedback(err instanceof Error ? err.message : 'No se pudo cifrar el mapa.');
    }
  };

  const handleImportEncrypted = async (event: React.FormEvent) => {
    event.preventDefault();
    setImportFeedback(null);
    if (!importFileText) {
      setImportFeedback('Selecciona primero un archivo .piiwash.enc local.');
      return;
    }
    if (!importPass) {
      setImportFeedback('Introduce la contraseña con la que se cifró el mapa.');
      return;
    }
    try {
      const nextStatus = await engine.importEncryptedSession(importFileText, importPass);
      setImportPass('');
      setImportFeedback(
        `Sesión cargada en memoria WASM (${nextStatus.sessionEntryCount} entidades listas para rehidratar).`,
      );
    } catch (err) {
      setImportFeedback(
        err instanceof Error ? err.message : 'Contraseña incorrecta o archivo alterado.',
      );
    }
  };

  const handleCopyRestored = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setRehydrateError('El navegador bloqueó el portapapeles. Puedes copiar el texto manualmente.');
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      {/* Encrypted session vault strip */}
      <section
        aria-label="Gestión del mapa reversible cifrado"
        className="border-b border-[#D8E0EB] bg-white"
      >
        <div className="mx-auto grid max-w-7xl gap-6 px-5 py-4 sm:px-8 lg:grid-cols-2">
          {/* Export */}
          <form onSubmit={(e) => void handleExportEncrypted(e)} className="space-y-2">
            <h2 className="text-xs font-semibold text-[#132238]">
              Exportar mapa cifrado (.piiwash.enc)
            </h2>
            <p className="text-xs text-[#52627A]">
              Cifra el mapa activo con Argon2id y XChaCha20-Poly1305. Compatible con la CLI.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                placeholder="Contraseña"
                aria-label="Contraseña para cifrar mapa"
                disabled={!hasSession || engine.isBusy}
                className="w-40 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs disabled:bg-[#F5F7FA]"
              />
              <input
                type="password"
                value={exportConfirm}
                onChange={(e) => setExportConfirm(e.target.value)}
                placeholder="Confirmar contraseña"
                aria-label="Confirmar contraseña para cifrar mapa"
                disabled={!hasSession || engine.isBusy}
                className="w-40 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs disabled:bg-[#F5F7FA]"
              />
              <button
                type="submit"
                disabled={!hasSession || engine.isBusy}
                className="rounded border border-[#132238] bg-[#132238] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1B56B8] hover:border-[#1B56B8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Cifrar y descargar
              </button>
            </div>
            {exportFeedback && <p className="text-xs text-[#1B56B8]">{exportFeedback}</p>}
          </form>

          {/* Import */}
          <form onSubmit={(e) => void handleImportEncrypted(e)} className="space-y-2 lg:border-l lg:border-[#D8E0EB] lg:pl-6">
            <h2 className="text-xs font-semibold text-[#132238]">
              Importar mapa cifrado (.piiwash.enc)
            </h2>
            <p className="text-xs text-[#52627A]">
              Restaura una sesión previa creada en el navegador o con `piiwash wash --map-out`.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={importFileRef}
                type="file"
                accept=".enc,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setImportFileName(file.name);
                    void file.text().then(setImportFileText);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238]"
              >
                {importFileName ? importFileName : 'Seleccionar .piiwash.enc'}
              </button>
              <input
                type="password"
                value={importPass}
                onChange={(e) => setImportPass(e.target.value)}
                placeholder="Contraseña del mapa"
                aria-label="Contraseña para descifrar mapa"
                disabled={engine.isBusy}
                className="w-44 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={!importFileText || !importPass || engine.isBusy}
                className="rounded bg-[#1B56B8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#154596] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Descifrar sesión
              </button>
            </div>
            {importFeedback && <p className="text-xs text-[#1B56B8]">{importFeedback}</p>}
          </form>
        </div>
      </section>

      {/* Main two-column rehydration desk */}
      <div className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 divide-y divide-[#D8E0EB] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <section aria-label="Respuesta con tokens" className="flex flex-col gap-4 px-5 py-5 sm:px-8">
          <div>
            <h2 className="text-sm font-semibold text-[#132238]">Respuesta del LLM con tokens</h2>
            <p className="text-xs text-[#52627A]">
              Pega aquí la respuesta que contiene identificadores como `[PERSONA_1]` o `[CORREO_1]`.
            </p>
          </div>

          <textarea
            aria-label="Texto con tokens para rehidratar"
            value={tokenizedInput}
            onChange={(e) => {
              setTokenizedInput(e.target.value);
              setRehydrateError(null);
            }}
            placeholder="Ejemplo: Contactar a [PERSONA_1] al correo [CORREO_1] sobre la cédula [DOCUMENTO_1]."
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
              Rehidratar respuesta
            </button>

            {!hasSession && (
              <span className="text-xs text-[#52627A]">
                Primero anonimiza en modo reversible o importa un archivo `.piiwash.enc`.
              </span>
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

        <section aria-label="Texto restaurado" className="flex flex-col gap-4 px-5 py-5 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#132238]">Texto restaurado</h2>
              <p className="text-xs text-[#52627A]">
                Rehidratación en una sola pasada para evitar sustituciones encadenadas.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyRestored()}
                disabled={!report}
                className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#1B56B8] hover:text-[#1B56B8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {copied ? 'Texto copiado' : 'Copiar texto restaurado'}
              </button>
              <button
                type="button"
                onClick={() => report && downloadTextFile('rehidratado.txt', report.text)}
                disabled={!report}
                className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Descargar texto
              </button>
            </div>
          </div>

          <pre
            aria-label="Resultado rehidratado"
            className="font-doc min-h-64 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded border border-[#D8E0EB] bg-white p-4 text-[13px] leading-relaxed text-[#132238]"
          >
            {report ? (
              report.text
            ) : (
              <span className="font-sans text-xs text-[#52627A]">
                El contenido con los valores originales restaurados aparecerá aquí.
              </span>
            )}
          </pre>

          {report && (
            <div className="space-y-2 rounded border border-[#D8E0EB] bg-white p-4 text-xs">
              <p className="font-semibold text-[#132238]">
                Tokens restaurados: {report.replaced_count}
              </p>
              {report.unknown_tokens.length > 0 && (
                <div className="rounded border border-[#B42318]/30 bg-[#B42318]/5 px-3 py-2 text-[#7A1811]">
                  <strong>Tokens desconocidos (dejados intactos):</strong>{' '}
                  <span className="font-doc">{report.unknown_tokens.join(', ')}</span>
                </div>
              )}
              {report.unused_session_tokens.length > 0 && (
                <p className="text-[#52627A]">
                  <strong>Tokens de la sesión no presentes en la respuesta:</strong>{' '}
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
