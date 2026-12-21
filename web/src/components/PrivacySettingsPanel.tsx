import { useRef, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type {
  CustomRule,
  DetectorConfig,
  FormatOptions,
  InputFormat,
  WasmRulePackResult,
} from '../types/piiwash';
import { downloadTextFile } from '../utils/files';

interface PrivacySettingsPanelProps {
  config: DetectorConfig;
  onChangeConfig: (next: DetectorConfig) => void;
  format: InputFormat;
  formatOptions: FormatOptions;
  onChangeFormatOptions: (next: FormatOptions) => void;
  onImportRulePack?: (json: string) => Promise<WasmRulePackResult>;
  onExportRulePack?: (name: string, description?: string) => Promise<string>;
}

const SAMPLE_TEAM_RULE_PACK_JSON = JSON.stringify(
  {
    format: 'piiwash-rules-v1',
    name: 'Support Team Synthetic Preset',
    description: 'Synthetic ticket IDs, account codes, and internal project codename.',
    detectors: {
      custom_rules: [
        {
          kind: 'regex',
          name: 'support_ticket',
          entity_type: { custom: 'TICKET' },
          pattern: '\\b(?:CASE|SUP)-\\d{4,8}\\b',
        },
        {
          kind: 'literal',
          name: 'internal_project',
          entity_type: 'organization',
          term: 'Project Orion',
          case_sensitive: false,
        },
      ],
    },
  },
  null,
  2,
);

const BUILTIN_DETECTOR_KEYS: Array<
  keyof Pick<DetectorConfig, 'email' | 'phone' | 'document_id' | 'credit_card' | 'ip_address'>
> = ['email', 'phone', 'document_id', 'credit_card', 'ip_address'];

export function PrivacySettingsPanel({
  config,
  onChangeConfig,
  format,
  formatOptions,
  onChangeFormatOptions,
  onImportRulePack,
  onExportRulePack,
}: PrivacySettingsPanelProps) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const [regexLabel, setRegexLabel] = useState('');
  const [regexPattern, setRegexPattern] = useState('');
  const [regexError, setRegexError] = useState<string | null>(null);
  const [packStatus, setPackStatus] = useState<string | null>(null);
  const [packError, setPackError] = useState<string | null>(null);
  const packInputRef = useRef<HTMLInputElement | null>(null);

  const applyRulePackJson = async (json: string) => {
    if (!onImportRulePack) return;
    setPackError(null);
    setPackStatus(null);
    try {
      const parsed = await onImportRulePack(json);
      setPackStatus(t.settings.packLoadedStatus(parsed.name, parsed.pack_rule_count));
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      setPackError(`${t.settings.packErrorPrefix} ${detail}`);
    }
  };

  const handleImportPackFile = async (file: File) => {
    try {
      const json = await file.text();
      await applyRulePackJson(json);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      setPackError(`${t.settings.packErrorPrefix} ${detail}`);
    }
  };

  const handleExportPack = async () => {
    if (!onExportRulePack) return;
    setPackError(null);
    setPackStatus(null);
    try {
      const json = await onExportRulePack(
        t.settings.defaultExportPackName,
        t.settings.defaultExportPackDesc,
      );
      downloadTextFile('team-rules.piiwash-rules.json', `${json}\n`, 'application/json;charset=utf-8');
      setPackStatus(t.settings.packExportedStatus);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      setPackError(`${t.settings.packErrorPrefix} ${detail}`);
    }
  };

  const toggleDetector = (
    key: keyof Pick<DetectorConfig, 'email' | 'phone' | 'document_id' | 'credit_card' | 'ip_address'>,
  ) => {
    onChangeConfig({ ...config, [key]: !config[key] });
  };

  const handleAddRegexRule = (event: React.FormEvent) => {
    event.preventDefault();
    const label = regexLabel.trim();
    const pattern = regexPattern.trim();
    if (!label || !pattern) {
      setRegexError(t.settings.regexValidationError);
      return;
    }
    const rule: CustomRule = {
      kind: 'regex',
      name: label,
      entity_type: { custom: label },
      pattern,
    };
    onChangeConfig({
      ...config,
      custom_rules: [...config.custom_rules, rule],
    });
    setRegexLabel('');
    setRegexPattern('');
    setRegexError(null);
  };

  const removeCustomRule = (index: number) => {
    onChangeConfig({
      ...config,
      custom_rules: config.custom_rules.filter((_, idx) => idx !== index),
    });
  };

  const activeCount = BUILTIN_DETECTOR_KEYS.filter((k) => config[k]).length;

  return (
    <section
      aria-label={t.settings.sectionAria}
      className="border-t border-[#D8E0EB] bg-white"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-controls="privacy-settings-panel"
          className="flex w-full items-center justify-between py-3 text-left text-sm font-medium text-[#132238] hover:text-[#1B56B8]"
        >
          <span>
            {t.settings.summary(activeCount, BUILTIN_DETECTOR_KEYS.length, config.custom_rules.length)}
          </span>
          <span className="text-xs text-[#52627A]">
            {isOpen ? t.settings.hide : t.settings.configure}
          </span>
        </button>

        {isOpen && (
          <div
            id="privacy-settings-panel"
            className="grid gap-6 border-t border-[#D8E0EB] py-5 lg:grid-cols-12"
          >
            <div className="space-y-3 lg:col-span-6">
              <h3 className="text-xs font-semibold text-[#132238]">{t.settings.builtinHeading}</h3>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {BUILTIN_DETECTOR_KEYS.map((key) => {
                  const meta = t.settings.detectors[key];
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-start gap-2.5 rounded border border-[#D8E0EB] bg-[#F5F7FA]/50 p-2.5 hover:border-[#1B56B8]/50"
                    >
                      <input
                        type="checkbox"
                        checked={config[key]}
                        onChange={() => toggleDetector(key)}
                        className="mt-0.5 h-4 w-4 accent-[#1B56B8]"
                      />
                      <span className="text-xs">
                        <span className="block font-medium text-[#132238]">{meta.label}</span>
                        <span className="block text-[#52627A]">{meta.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4 lg:col-span-6">
              <div>
                <h3 className="text-xs font-semibold text-[#132238]">
                  {t.settings.customRegexHeading}
                </h3>
                <form onSubmit={handleAddRegexRule} className="mt-2 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={regexLabel}
                    onChange={(e) => setRegexLabel(e.target.value)}
                    placeholder={t.settings.regexLabelPlaceholder}
                    aria-label={t.settings.regexLabelAria}
                    className="w-36 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs text-[#132238]"
                  />
                  <input
                    type="text"
                    spellCheck={false}
                    autoComplete="off"
                    value={regexPattern}
                    onChange={(e) => setRegexPattern(e.target.value)}
                    placeholder={t.settings.regexPatternPlaceholder}
                    aria-label={t.settings.regexPatternAria}
                    className="font-doc min-w-48 flex-1 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs text-[#132238]"
                  />
                  <button
                    type="submit"
                    className="rounded border border-[#132238] bg-[#132238] px-3 py-1.5 text-xs font-medium text-white hover:border-[#1B56B8] hover:bg-[#1B56B8]"
                  >
                    {t.settings.addRuleBtn}
                  </button>
                </form>
                {regexError && (
                  <p role="alert" className="mt-1 text-xs text-[#B42318]">
                    {regexError}
                  </p>
                )}
              </div>

              {config.custom_rules.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-medium text-[#52627A]">
                    {t.settings.activeRulesHeading}
                  </h4>
                  <ul className="flex flex-wrap gap-2">
                    {config.custom_rules.map((rule, idx) => (
                      <li
                        key={`${rule.name}-${idx}`}
                        className="inline-flex items-center gap-2 rounded border border-[#D8E0EB] bg-[#F5F7FA] px-2.5 py-1 text-xs text-[#132238]"
                      >
                        <span className="font-medium">
                          {rule.kind === 'literal'
                            ? t.settings.termPrefix(rule.term)
                            : t.settings.regexPrefix(rule.name)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCustomRule(idx)}
                          aria-label={t.settings.removeRuleAria(rule.name)}
                          className="text-[#52627A] hover:text-[#B42318]"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(format === 'csv' || format === 'json') && (
                <div className="border-t border-[#D8E0EB] pt-3">
                  <h3 className="text-xs font-semibold text-[#132238]">
                    {t.settings.formatOptionsHeading(format.toUpperCase())}
                  </h3>
                  {format === 'csv' && (
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
                      <label className="flex items-center gap-2">
                        <span className="text-[#52627A]">{t.settings.csvDelimiterLabel}</span>
                        <select
                          value={
                            formatOptions.csv.delimiter === null
                              ? 'auto'
                              : String(formatOptions.csv.delimiter)
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            onChangeFormatOptions({
                              ...formatOptions,
                              csv: {
                                ...formatOptions.csv,
                                delimiter: val === 'auto' ? null : Number(val),
                              },
                            });
                          }}
                          className="rounded border border-[#D8E0EB] bg-white px-2 py-1 text-xs"
                        >
                          <option value="auto">{t.settings.csvAuto}</option>
                          <option value="44">{t.settings.csvComma}</option>
                          <option value="59">{t.settings.csvSemicolon}</option>
                          <option value="9">{t.settings.csvTab}</option>
                          <option value="124">{t.settings.csvPipe}</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={formatOptions.csv.has_headers}
                          onChange={(e) =>
                            onChangeFormatOptions({
                              ...formatOptions,
                              csv: { ...formatOptions.csv, has_headers: e.target.checked },
                            })
                          }
                          className="h-4 w-4 accent-[#1B56B8]"
                        />
                        <span>{t.settings.csvHasHeaders}</span>
                      </label>
                    </div>
                  )}
                  {format === 'json' && (
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={formatOptions.json.pretty}
                          onChange={(e) =>
                            onChangeFormatOptions({
                              ...formatOptions,
                              json: { ...formatOptions.json, pretty: e.target.checked },
                            })
                          }
                          className="h-4 w-4 accent-[#1B56B8]"
                        />
                        <span>{t.settings.jsonPretty}</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {onImportRulePack && onExportRulePack && (
                <div className="border-t border-[#D8E0EB] pt-3">
                  <h3 className="text-xs font-semibold text-[#132238]">
                    {t.settings.rulePackHeading}
                  </h3>
                  <p className="mt-1 text-xs text-[#52627A]">{t.settings.rulePackHint}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => packInputRef.current?.click()}
                      className="rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#132238] hover:border-[#1B56B8] hover:text-[#1B56B8]"
                    >
                      {t.settings.importPackBtn}
                    </button>
                    <input
                      ref={packInputRef}
                      type="file"
                      accept=".json,.piiwash-rules.json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          void handleImportPackFile(file);
                          e.target.value = '';
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleExportPack()}
                      className="rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#132238] hover:border-[#1B56B8] hover:text-[#1B56B8]"
                    >
                      {t.settings.exportPackBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => void applyRulePackJson(SAMPLE_TEAM_RULE_PACK_JSON)}
                      className="rounded border border-[#D8E0EB] bg-[#F5F7FA] px-2.5 py-1.5 text-xs font-medium text-[#52627A] hover:border-[#132238] hover:text-[#132238]"
                    >
                      {t.settings.loadSamplePackBtn}
                    </button>
                  </div>
                  {packStatus && (
                    <p role="status" aria-live="polite" className="mt-1.5 text-xs text-[#1B56B8]">
                      {packStatus}
                    </p>
                  )}
                  {packError && (
                    <p role="alert" className="mt-1.5 text-xs text-[#B42318]">
                      {packError}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
