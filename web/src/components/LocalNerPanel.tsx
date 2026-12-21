import { useRef } from 'react';
import { useI18n } from '../i18n/useI18n';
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
  const { t } = useI18n();
  const localFilesRef = useRef<HTMLInputElement | null>(null);

  const isReady = ner.lifecycle === 'ready';
  const isLoading = ner.lifecycle === 'loading';

  return (
    <section
      aria-label={t.ner.sectionAria}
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
              <span>{t.ner.toggleLabel}</span>
            </label>

            <span role="status" aria-live="polite" className="text-xs text-[#52627A]">
              {isLoading && t.ner.loadingStatus}
              {isReady &&
                ner.modelInfo &&
                t.ner.readyStatus(
                  ner.modelInfo.label,
                  ner.modelInfo.vocabSize.toLocaleString(),
                  ner.lastInferenceMs,
                )}
              {!isLoading && !isReady && t.ner.idleHint}
            </span>
          </div>

          {isReady && (
            <button
              type="button"
              onClick={() => void ner.unload()}
              className="rounded border border-[#D8E0EB] px-2.5 py-1 text-xs font-medium text-[#52627A] hover:border-[#B42318] hover:text-[#B42318]"
            >
              {t.ner.unloadBtn}
            </button>
          )}
        </div>

        {ner.enabled && (
          <div className="mt-3 space-y-3 border-t border-[#D8E0EB] pt-3">
            {!isPlainText && (
              <p className="text-xs text-[#52627A]">
                {t.ner.plainOnlyHintPrefix}
                <strong>{t.ner.plainOnlyHintStrong}</strong>
                {t.ner.plainOnlyHintSuffix}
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
                  {isReady ? t.ner.reloadSelfBtn : t.ner.loadSelfBtn}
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
                  {t.ner.selectFilesBtn}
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
                  <span>{t.ner.catPerson}</span>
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
                  <span>{t.ner.catOrg}</span>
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
                  <span>{t.ner.catLoc}</span>
                </label>

                <label className="inline-flex items-center gap-2 border-l border-[#D8E0EB] pl-3">
                  <span className="text-[#52627A]">
                    {t.ner.thresholdLabel(Math.round(ner.minConfidence * 100))}
                  </span>
                  <input
                    type="range"
                    min={0.5}
                    max={0.95}
                    step={0.05}
                    value={ner.minConfidence}
                    onChange={(e) => ner.setMinConfidence(Number(e.target.value))}
                    aria-label={t.ner.thresholdAria}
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
                {t.ner.disclaimerBeforeCode1}
                <code className="font-doc">onnxruntime-web</code>
                {t.ner.disclaimerBetweenCodes}
                <code className="font-doc">/ort/</code>
                {t.ner.disclaimerAfterCode2}
              </p>

              {cachedModelFiles > 0 && (
                <div className="flex shrink-0 items-center gap-2">
                  <span>{t.ner.offlineCacheCount(cachedModelFiles)}</span>
                  <button
                    type="button"
                    onClick={() => void onClearModelCache()}
                    className="rounded border border-[#D8E0EB] px-2 py-0.5 text-xs text-[#52627A] hover:border-[#B42318] hover:text-[#B42318]"
                  >
                    {t.ner.clearOfflineCacheBtn}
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
