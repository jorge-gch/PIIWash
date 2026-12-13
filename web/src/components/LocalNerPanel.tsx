import { useRef } from 'react';
import type { UseLocalNerResult } from '../hooks/useLocalNer';

interface LocalNerPanelProps {
  ner: UseLocalNerResult;
  isPlainText: boolean;
  cachedModelFiles: number;
  onRefreshModelCache: () => Promise<void>;
  onClearModelCache: () => Promise<void>;
}

export function LocalNerPanel({
  ner,
  isPlainText,
  cachedModelFiles,
  onRefreshModelCache,
  onClearModelCache,
}: LocalNerPanelProps) {
  const localFilesRef = useRef<HTMLInputElement | null>(null);

  const isReady = ner.lifecycle === 'ready';
  const isLoading = ner.lifecycle === 'loading';

  return (
    <section
      aria-label="Detección neuronal local NER con ONNX Runtime Web"
      className="border-t border-[#D8E0EB] bg-white"
    >
      <div className="mx-auto max-w-7xl px-5 py-3 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-[#132238]">
              <input
                type="checkbox"
                checked={ner.enabled}
                onChange={(e) => ner.setEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#1B56B8]"
              />
              <span>Detección neuronal local (NER ONNX)</span>
            </label>

            <span className="text-xs text-[#52627A]">
              {isLoading && 'Cargando modelo ONNX en Web Worker...'}
              {isReady &&
                ner.modelInfo &&
                `Modelo activo: ${ner.modelInfo.label} (${ner.modelInfo.vocabSize.toLocaleString()} tokens)${
                  ner.lastInferenceMs !== null
                    ? `, última inferencia ${ner.lastInferenceMs} ms`
                    : ''
                }`}
              {!isLoading &&
                !isReady &&
                'Opcional: detecta nombres propios, organizaciones y ubicaciones en texto libre sin salir del navegador.'}
            </span>
          </div>

          {isReady && (
            <button
              type="button"
              onClick={() => void ner.unload()}
              className="rounded border border-[#D8E0EB] px-2.5 py-1 text-xs font-medium text-[#52627A] hover:border-[#B42318] hover:text-[#B42318]"
            >
              Liberar modelo de memoria
            </button>
          )}
        </div>

        {ner.enabled && (
          <div className="mt-3 space-y-3 border-t border-[#D8E0EB] pt-3">
            {!isPlainText && (
              <p className="text-xs text-[#52627A]">
                El modelo NER neuronal analiza prosa en <strong>Texto plano</strong> (donde existe
                contexto gramatical). En CSV, JSON y Logs se utiliza el motor determinista Rust.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() =>
                    void ner.loadFromSelfOrigin('/models/ner').finally(() => {
                      void onRefreshModelCache();
                    })
                  }
                  className="rounded border border-[#132238] bg-[#132238] px-3 py-1.5 text-xs font-medium text-white hover:border-[#1B56B8] hover:bg-[#1B56B8] disabled:opacity-45"
                >
                  {isReady ? 'Recargar desde /models/ner' : 'Cargar modelo local (/models/ner)'}
                </button>

                <input
                  ref={localFilesRef}
                  type="file"
                  multiple
                  accept=".onnx,.txt,.json"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void ner.loadFromLocalFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => localFilesRef.current?.click()}
                  className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238] disabled:opacity-45"
                >
                  Seleccionar archivos locales (.onnx + vocab + config)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ner.categories.person}
                    onChange={(e) =>
                      ner.setCategories({ ...ner.categories, person: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#1B56B8]"
                  />
                  <span>Personas</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ner.categories.organization}
                    onChange={(e) =>
                      ner.setCategories({ ...ner.categories, organization: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#1B56B8]"
                  />
                  <span>Organizaciones</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ner.categories.location}
                    onChange={(e) =>
                      ner.setCategories({ ...ner.categories, location: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#1B56B8]"
                  />
                  <span>Ubicaciones</span>
                </label>

                <label className="inline-flex items-center gap-2 border-l border-[#D8E0EB] pl-3">
                  <span className="text-[#52627A]">
                    Umbral: {Math.round(ner.minConfidence * 100)}%
                  </span>
                  <input
                    type="range"
                    min={0.5}
                    max={0.95}
                    step={0.05}
                    value={ner.minConfidence}
                    onChange={(e) => ner.setMinConfidence(Number(e.target.value))}
                    aria-label="Umbral mínimo de confianza NER"
                    className="w-24 accent-[#1B56B8]"
                  />
                </label>
              </div>
            </div>

            {ner.error && (
              <div
                role="alert"
                className="rounded border border-[#B42318]/40 bg-[#B42318]/5 px-3 py-2 text-xs text-[#B42318]"
              >
                {ner.error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52627A]">
              <p>
                Todo se ejecuta localmente mediante <code className="font-doc">onnxruntime-web</code>{' '}
                con binarios WASM en <code className="font-doc">/ort/</code> (sin CDN). Los modelos
                NER son probabilísticos: pueden omitir nombres poco frecuentes o marcar marcas/ciudades
                comunes; revisa siempre las detecciones antes de redactar.
              </p>

              {cachedModelFiles > 0 && (
                <div className="flex shrink-0 items-center gap-2">
                  <span>
                    Caché offline de modelos: {cachedModelFiles}{' '}
                    {cachedModelFiles === 1 ? 'archivo' : 'archivos'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void onClearModelCache()}
                    className="rounded border border-[#D8E0EB] px-2 py-0.5 text-xs text-[#52627A] hover:border-[#B42318] hover:text-[#B42318]"
                  >
                    Borrar caché offline
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
