import { useRef, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { UseLocalNerResult } from '../hooks/useLocalNer';
import type { UsePiiWashEngineResult } from '../hooks/usePiiWashEngine';
import type {
  CustomRule,
  DetectorConfig,
  FormatOptions,
  InputFormat,
  IrreversibleStyle,
  TransformMode,
  WasmDetection,
  WasmTransformResult,
} from '../types/piiwash';
import {
  categoryHighlightClass,
  downloadTextFile,
  extensionForFormat,
  inferFormatFromFilename,
} from '../utils/files';
import { AnnotatedPreview } from './AnnotatedPreview';
import { LocalNerPanel } from './LocalNerPanel';
import { PrivacySettingsPanel } from './PrivacySettingsPanel';

interface AnonymizeWorkspaceProps {
  engine: UsePiiWashEngineResult;
  ner: UseLocalNerResult;
  cachedModelFiles: number;
  onRefreshModelCache: () => Promise<void>;
  onClearModelCache: () => Promise<void>;
  config: DetectorConfig;
  onChangeConfig: (next: DetectorConfig) => void;
  formatOptions: FormatOptions;
  onChangeFormatOptions: (next: FormatOptions) => void;
  onGoToRehydrate: () => void;
}

export function AnonymizeWorkspace({
  engine,
  ner,
  cachedModelFiles,
  onRefreshModelCache,
  onClearModelCache,
  config,
  onChangeConfig,
  formatOptions,
  onChangeFormatOptions,
  onGoToRehydrate,
}: AnonymizeWorkspaceProps) {
  const { locale, t } = useI18n();
  const [inputText, setInputText] = useState('');
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [format, setFormat] = useState<InputFormat>('plain');
  const [modeKind, setModeKind] = useState<'reversible' | 'irreversible'>('reversible');
  const [irreversibleStyle, setIrreversibleStyle] = useState<IrreversibleStyle>('category_tag');

  const [detections, setDetections] = useState<WasmDetection[] | null>(null);
  const [excludedIds, setExcludedIds] = useState<Set<number>>(new Set());
  const [leftView, setLeftView] = useState<'edit' | 'review'>('edit');

  const [result, setResult] = useState<WasmTransformResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [quickTerm, setQuickTerm] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isNerDetecting, setIsNerDetecting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveConfig: DetectorConfig = { ...config, token_locale: locale };

  const formatTabs: Array<{ id: InputFormat; label: string }> = [
    { id: 'plain', label: t.anonymize.formatPlain },
    { id: 'csv', label: t.anonymize.formatCsv },
    { id: 'json', label: t.anonymize.formatJson },
    { id: 'log', label: t.anonymize.formatLog },
  ];

  const currentMode: TransformMode =
    modeKind === 'reversible'
      ? { mode: 'reversible' }
      : { mode: 'irreversible', style: irreversibleStyle };

  const handleInputChange = (value: string) => {
    setInputText(value);
    setDetections(null);
    setExcludedIds(new Set());
    setLeftView('edit');
    setErrorMessage(null);
  };

  const handleLoadLocalFile = async (file: File) => {
    try {
      const text = await file.text();
      setInputText(text);
      setLoadedFileName(file.name);
      setFormat(inferFormatFromFilename(file.name));
      setDetections(null);
      setExcludedIds(new Set());
      setResult(null);
      setLeftView('edit');
      setErrorMessage(null);
    } catch {
      setErrorMessage(t.anonymize.errReadFile);
    }
  };

  const handleLoadSyntheticDemo = () => {
    const demoTerm = t.anonymize.demoPersonTerm;
    const hasDemoRule = config.custom_rules.some(
      (r) => r.kind === 'literal' && r.term.toLowerCase() === demoTerm.toLowerCase(),
    );
    if (!hasDemoRule) {
      const rule: CustomRule = {
        kind: 'literal',
        name: `demo_person_${locale}`,
        entity_type: 'person',
        term: demoTerm,
        case_sensitive: false,
      };
      onChangeConfig({ ...config, custom_rules: [...config.custom_rules, rule] });
    }
    setFormat('plain');
    setLoadedFileName(null);
    setInputText(t.anonymize.demoText);
    setDetections(null);
    setExcludedIds(new Set());
    setResult(null);
    setLeftView('edit');
    setErrorMessage(null);
  };

  const handleAddQuickTerm = (event: React.FormEvent) => {
    event.preventDefault();
    const term = quickTerm.trim();
    if (!term) return;
    const rule: CustomRule = {
      kind: 'literal',
      name: `term_${config.custom_rules.length + 1}`,
      entity_type: 'person',
      term,
      case_sensitive: false,
    };
    onChangeConfig({ ...config, custom_rules: [...config.custom_rules, rule] });
    setQuickTerm('');
    setDetections(null);
    setExcludedIds(new Set());
  };

  const handleAnalyze = async () => {
    if (!inputText.trim()) {
      setErrorMessage(t.anonymize.errEmptyAnalyze);
      return;
    }
    setErrorMessage(null);
    try {
      let found: WasmDetection[];
      if (ner.enabled && ner.lifecycle === 'ready') {
        setIsNerDetecting(true);
        const nerRes = await ner.detect(inputText).finally(() => setIsNerDetecting(false));
        found = await engine.analyzeWithExternal(inputText, effectiveConfig, nerRes.detections);
      } else {
        found = await engine.analyze(inputText, effectiveConfig);
      }
      setDetections(found);
      setExcludedIds(new Set());
      setLeftView('review');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t.anonymize.errAnalyzeFailed);
    }
  };

  const handleToggleDetection = (id: number) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleApplyTransform = async () => {
    if (!inputText.trim()) {
      setErrorMessage(t.anonymize.errEmptyTransform);
      return;
    }
    setErrorMessage(null);
    setCopied(false);

    try {
      if (format === 'plain' && detections !== null) {
        const approved = detections.filter((d) => !excludedIds.has(d.id));
        const res = await engine.applyReviewed(inputText, approved, currentMode, locale);
        setResult(res);
      } else if (format === 'plain' && ner.enabled && ner.lifecycle === 'ready') {
        setIsNerDetecting(true);
        const nerRes = await ner.detect(inputText).finally(() => setIsNerDetecting(false));
        const merged = await engine.analyzeWithExternal(
          inputText,
          effectiveConfig,
          nerRes.detections,
        );
        setDetections(merged);
        setExcludedIds(new Set());
        const res = await engine.applyReviewed(inputText, merged, currentMode, locale);
        setResult(res);
      } else {
        const res = await engine.processFormat(
          inputText,
          format,
          formatOptions,
          effectiveConfig,
          currentMode,
        );
        setResult(res);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t.anonymize.errTransformFailed);
    }
  };

  const handleCopyResult = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMessage(t.anonymize.errClipboard);
    }
  };

  const handleDownloadResult = () => {
    if (!result) return;
    const ext = extensionForFormat(format);
    const base = loadedFileName
      ? loadedFileName.replace(/\.[^.]+$/, '')
      : t.anonymize.defaultDownloadBase;
    downloadTextFile(`${base}.piiwash.${ext}`, result.text);
  };

  const approvedCount =
    detections === null ? 0 : detections.filter((d) => !excludedIds.has(d.id)).length;
  const isIrreversible = modeKind === 'irreversible';

  const primaryActionLabel =
    format === 'plain'
      ? detections !== null
        ? isIrreversible
          ? t.anonymize.redactSelected(approvedCount)
          : t.anonymize.pseudonymizeSelected(approvedCount)
        : isIrreversible
          ? t.anonymize.applyIrreversible
          : t.anonymize.pseudonymizeText
      : isIrreversible
        ? t.anonymize.redactFormat(format.toUpperCase())
        : t.anonymize.pseudonymizeFormat(format.toUpperCase());

  return (
    <div className="flex flex-1 flex-col">
      {/* Toolbar strip */}
      <div className="border-b border-[#D8E0EB] bg-white/80">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3 sm:px-8">
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label={t.anonymize.formatGroupAria}
              className="inline-flex rounded-md border border-[#D8E0EB] bg-[#F5F7FA] p-0.5"
            >
              {formatTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={format === tab.id}
                  onClick={() => {
                    setFormat(tab.id);
                    setDetections(null);
                    setLeftView('edit');
                    setErrorMessage(null);
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    format === tab.id
                      ? 'bg-white text-[#132238] shadow-xs'
                      : 'text-[#52627A] hover:text-[#132238]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[#D8E0EB]" aria-hidden="true" />

            <div
              role="group"
              aria-label={t.anonymize.modeGroupAria}
              className="inline-flex rounded-md border border-[#D8E0EB] bg-[#F5F7FA] p-0.5"
            >
              <button
                type="button"
                aria-pressed={!isIrreversible}
                onClick={() => setModeKind('reversible')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  !isIrreversible
                    ? 'bg-[#1B56B8] text-white'
                    : 'text-[#52627A] hover:text-[#132238]'
                }`}
              >
                {t.anonymize.modeReversible}
              </button>
              <button
                type="button"
                aria-pressed={isIrreversible}
                onClick={() => setModeKind('irreversible')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  isIrreversible
                    ? 'bg-[#B42318] text-white'
                    : 'text-[#52627A] hover:text-[#132238]'
                }`}
              >
                {t.anonymize.modeIrreversible}
              </button>
            </div>

            {isIrreversible && (
              <select
                aria-label={t.anonymize.irreversibleStyleAria}
                value={irreversibleStyle}
                onChange={(e) => setIrreversibleStyle(e.target.value as IrreversibleStyle)}
                className="rounded border border-[#B42318]/40 bg-white px-2 py-1 text-xs text-[#132238]"
              >
                <option value="category_tag">{t.anonymize.styleCategory}</option>
                <option value="redacted">{t.anonymize.styleRedacted}</option>
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.csv,.tsv,.json,.log,.jsonl,.ndjson"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleLoadLocalFile(file);
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238]"
            >
              {t.anonymize.loadLocalFile}
            </button>
            <button
              type="button"
              onClick={handleLoadSyntheticDemo}
              className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#52627A] hover:border-[#1B56B8] hover:text-[#1B56B8]"
            >
              {t.anonymize.loadDemo}
            </button>
          </div>
        </div>
      </div>

      {/* Mode banner */}
      {isIrreversible && (
        <div
          role="note"
          className="border-b border-[#B42318]/25 bg-[#B42318]/5 px-5 py-2 text-xs text-[#7A1811] sm:px-8"
        >
          <div className="mx-auto max-w-7xl">
            <strong>{t.anonymize.irreversibleBannerTitle}</strong> {t.anonymize.irreversibleBannerBody}
          </div>
        </div>
      )}

      {/* Main two-column workbench */}
      <div className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 divide-y divide-[#D8E0EB] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {/* Left column: Input & Interactive Review */}
        <section
          aria-label={t.anonymize.inputSectionAria}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) {
              void handleLoadLocalFile(file);
            }
          }}
          className={`flex flex-col gap-4 px-5 py-5 sm:px-8 ${
            isDragging ? 'bg-[#1B56B8]/5' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#132238]">
                {t.anonymize.inputHeading}
                {loadedFileName ? ` (${loadedFileName})` : ''}
              </h2>
              <p className="text-xs text-[#52627A]">{t.anonymize.inputHint}</p>
            </div>

            {format === 'plain' && detections !== null && (
              <div
                role="group"
                aria-label={t.preview.ariaLabel}
                className="inline-flex rounded border border-[#D8E0EB] bg-white p-0.5 text-xs"
              >
                <button
                  type="button"
                  aria-pressed={leftView === 'edit'}
                  onClick={() => setLeftView('edit')}
                  className={`rounded px-2.5 py-1 font-medium ${
                    leftView === 'edit' ? 'bg-[#132238] text-white' : 'text-[#52627A]'
                  }`}
                >
                  {t.anonymize.editTextTab}
                </button>
                <button
                  type="button"
                  aria-pressed={leftView === 'review'}
                  onClick={() => setLeftView('review')}
                  className={`rounded px-2.5 py-1 font-medium ${
                    leftView === 'review' ? 'bg-[#132238] text-white' : 'text-[#52627A]'
                  }`}
                >
                  {t.anonymize.reviewTab(approvedCount, detections.length)}
                </button>
              </div>
            )}
          </div>

          {leftView === 'review' && format === 'plain' && detections !== null ? (
            <AnnotatedPreview
              text={inputText}
              detections={detections}
              excludedIds={excludedIds}
              onToggleDetection={handleToggleDetection}
            />
          ) : (
            <textarea
              aria-label={t.anonymize.inputTextareaAria}
              value={inputText}
              onChange={(e) => handleInputChange(e.target.value)}
              placeholder={t.anonymize.inputPlaceholder}
              rows={11}
              className="doc-surface min-h-64 w-full resize-y rounded border border-[#D8E0EB] bg-white p-4 text-[13px] leading-relaxed text-[#132238] placeholder:text-[#52627A]/70 focus:border-[#1B56B8]"
            />
          )}

          {/* Primary actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {format === 'plain' && (
                <button
                  type="button"
                  onClick={() => void handleAnalyze()}
                  disabled={
                    !engine.isReady ||
                    engine.isBusy ||
                    isNerDetecting ||
                    ner.lifecycle === 'loading' ||
                    !inputText.trim()
                  }
                  className="rounded border border-[#132238] bg-white px-3.5 py-2 text-xs font-medium text-[#132238] hover:bg-[#132238] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {t.anonymize.analyzeAndReview}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleApplyTransform()}
                disabled={
                  !engine.isReady ||
                  engine.isBusy ||
                  isNerDetecting ||
                  ner.lifecycle === 'loading' ||
                  !inputText.trim()
                }
                className={`rounded px-4 py-2 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-45 ${
                  isIrreversible
                    ? 'bg-[#B42318] hover:bg-[#911b12]'
                    : 'bg-[#1B56B8] hover:bg-[#154596]'
                }`}
              >
                {primaryActionLabel}
              </button>
            </div>

            {inputText && (
              <button
                type="button"
                onClick={() => {
                  setInputText('');
                  setLoadedFileName(null);
                  setDetections(null);
                  setExcludedIds(new Set());
                  setResult(null);
                  setLeftView('edit');
                  setErrorMessage(null);
                }}
                className="text-xs text-[#52627A] hover:text-[#B42318]"
              >
                {t.anonymize.clearInput}
              </button>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded border border-[#B42318]/40 bg-[#B42318]/5 px-3 py-2 text-xs text-[#B42318]"
            >
              {errorMessage}
            </div>
          )}

          {/* Quick custom person/entity term */}
          <form
            onSubmit={handleAddQuickTerm}
            className="flex flex-wrap items-center gap-2 border-t border-[#D8E0EB] pt-3"
          >
            <label htmlFor="quick-term-input" className="text-xs font-medium text-[#52627A]">
              {t.anonymize.quickTermLabel}
            </label>
            <input
              id="quick-term-input"
              type="text"
              value={quickTerm}
              onChange={(e) => setQuickTerm(e.target.value)}
              placeholder={t.anonymize.quickTermPlaceholder}
              className="min-w-48 flex-1 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs text-[#132238]"
            />
            <button
              type="submit"
              disabled={!quickTerm.trim()}
              className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#1B56B8] hover:text-[#1B56B8] disabled:opacity-45"
            >
              {t.anonymize.quickTermAdd}
            </button>
          </form>

          {/* Interactive detections review list (plain text) */}
          {format === 'plain' && detections !== null && (
            <div className="space-y-2 border-t border-[#D8E0EB] pt-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#132238]">
                  {t.anonymize.detectionsHeading(approvedCount, detections.length)}
                </h3>
                {detections.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setExcludedIds(
                        excludedIds.size === detections.length
                          ? new Set()
                          : new Set(detections.map((d) => d.id)),
                      )
                    }
                    className="text-xs text-[#1B56B8] hover:underline"
                  >
                    {excludedIds.size === detections.length
                      ? t.anonymize.selectAll
                      : t.anonymize.deselectAll}
                  </button>
                )}
              </div>

              {detections.length === 0 ? (
                <p className="text-xs text-[#52627A]">{t.anonymize.noDetectionsFound}</p>
              ) : (
                <ul className="max-h-52 divide-y divide-[#D8E0EB]/70 overflow-y-auto rounded border border-[#D8E0EB] bg-white">
                  {detections.map((det) => {
                    const isExcluded = excludedIds.has(det.id);
                    const preview = inputText.slice(det.start_utf16, det.end_utf16);
                    return (
                      <li
                        key={det.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={!isExcluded}
                            onChange={() => handleToggleDetection(det.id)}
                            className="h-3.5 w-3.5 accent-[#1B56B8]"
                          />
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${categoryHighlightClass(
                              det.category,
                            )}`}
                          >
                            {det.category}
                          </span>
                          <span
                            className={`font-doc truncate ${
                              isExcluded ? 'text-[#52627A] line-through' : 'text-[#132238]'
                            }`}
                          >
                            {preview}
                          </span>
                        </label>
                        <span className="shrink-0 text-[11px] text-[#52627A]">
                          {t.anonymize.confidenceLabel(det.confidence)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* Right column: Protected output & statistics */}
        <section
          aria-label={t.anonymize.outputSectionAria}
          className="flex flex-col gap-4 px-5 py-5 sm:px-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#132238]">{t.anonymize.outputHeading}</h2>
              <p className="text-xs text-[#52627A]">{t.anonymize.outputHint}</p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyResult()}
                disabled={!result}
                className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#1B56B8] hover:text-[#1B56B8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {copied ? t.anonymize.resultCopied : t.anonymize.copyResult}
              </button>
              <button
                type="button"
                onClick={handleDownloadResult}
                disabled={!result}
                className="rounded border border-[#D8E0EB] bg-white px-3 py-1.5 text-xs font-medium text-[#132238] hover:border-[#132238] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {t.anonymize.downloadFile}
              </button>
            </div>
          </div>

          <pre
            aria-label={t.anonymize.outputPreAria}
            translate="no"
            className="font-doc min-h-64 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded border border-[#D8E0EB] bg-white p-4 text-[13px] leading-relaxed text-[#132238]"
          >
            {result ? (
              result.text
            ) : (
              <span className="font-sans text-xs text-[#52627A]">
                {t.anonymize.outputEmptyPlaceholder}
              </span>
            )}
          </pre>

          {result && result.warnings.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="rounded border border-amber-600/30 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              <p className="font-medium">{t.anonymize.warningsHeading}</p>
              <ul className="mt-1 list-disc pl-4">
                {result.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Statistics panel */}
          <div className="rounded border border-[#D8E0EB] bg-white p-4">
            <h3 className="text-xs font-semibold text-[#132238]">{t.anonymize.statsHeading}</h3>
            {result ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-6 text-xs">
                  <div>
                    <span className="block text-[#52627A]">{t.anonymize.statsReplacements}</span>
                    <span className="text-lg font-semibold tabular-nums text-[#132238]">
                      {result.stats.total_replacements}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#52627A]">{t.anonymize.statsUnique}</span>
                    <span className="text-lg font-semibold tabular-nums text-[#132238]">
                      {result.stats.unique_entities}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#52627A]">{t.anonymize.statsReversibleState}</span>
                    <span
                      className={`text-sm font-semibold ${
                        result.has_session ? 'text-[#1B56B8]' : 'text-[#B42318]'
                      }`}
                    >
                      {result.has_session
                        ? t.anonymize.statsSessionActive(result.session_entry_count)
                        : t.anonymize.statsNoSession}
                    </span>
                  </div>
                </div>

                {Object.keys(result.stats.counts_by_type).length > 0 && (
                  <div className="flex flex-wrap gap-2 border-t border-[#D8E0EB] pt-3">
                    {Object.entries(result.stats.counts_by_type).map(([category, count]) => (
                      <span
                        key={category}
                        className={`inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium ${categoryHighlightClass(
                          category,
                        )}`}
                      >
                        <span>{category}</span>
                        <span className="font-semibold">{count}</span>
                      </span>
                    ))}
                  </div>
                )}

                {result.has_session && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D8E0EB] pt-3 text-xs">
                    <span className="text-[#52627A]">{t.anonymize.statsGoToRehydrateHint}</span>
                    <button
                      type="button"
                      onClick={onGoToRehydrate}
                      className="font-medium text-[#1B56B8] hover:underline"
                    >
                      {t.anonymize.statsGoToRehydrateBtn}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-[#52627A]">{t.anonymize.statsEmpty}</p>
            )}
          </div>

          <p className="text-xs leading-relaxed text-[#52627A]">
            <strong>{t.anonymize.privacyNoteTitle}</strong> {t.anonymize.privacyNoteBody}
          </p>
        </section>
      </div>

      {/* Optional Local ONNX NER panel */}
      <LocalNerPanel
        ner={ner}
        isPlainText={format === 'plain'}
        cachedModelFiles={cachedModelFiles}
        onRefreshModelCache={onRefreshModelCache}
        onClearModelCache={onClearModelCache}
      />

      {/* Collapsible privacy and format configuration */}
      <PrivacySettingsPanel
        config={effectiveConfig}
        onChangeConfig={onChangeConfig}
        format={format}
        formatOptions={formatOptions}
        onChangeFormatOptions={onChangeFormatOptions}
        onImportRulePack={async (json) => {
          const parsed = await engine.parseRulePack(json, effectiveConfig);
          onChangeConfig(parsed.config);
          return parsed;
        }}
        onExportRulePack={(name, description) =>
          engine.exportRulePack(name, effectiveConfig, description)
        }
      />
    </div>
  );
}
