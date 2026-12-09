import { useState } from 'react';
import type { CustomRule, DetectorConfig, FormatOptions, InputFormat } from '../types/piiwash';

interface PrivacySettingsPanelProps {
  config: DetectorConfig;
  onChangeConfig: (next: DetectorConfig) => void;
  format: InputFormat;
  formatOptions: FormatOptions;
  onChangeFormatOptions: (next: FormatOptions) => void;
}

const BUILTIN_DETECTORS: Array<{
  key: keyof Pick<DetectorConfig, 'email' | 'phone' | 'document_id' | 'credit_card' | 'ip_address'>;
  label: string;
  hint: string;
}> = [
  { key: 'email', label: 'Correos electrónicos', hint: 'Direcciones estándar y logs clave=valor' },
  { key: 'phone', label: 'Teléfonos', hint: 'Internacionales E.164 y locales formateados' },
  {
    key: 'document_id',
    label: 'Documentos de identidad',
    hint: 'Cédula, CC, DNI/NIE, SSN, RUT, CURP por contexto o formato',
  },
  {
    key: 'credit_card',
    label: 'Tarjetas bancarias',
    hint: 'Validadas con algoritmo de Luhn y prefijos de red',
  },
  { key: 'ip_address', label: 'Direcciones IP', hint: 'IPv4 e IPv6 válidas' },
];

export function PrivacySettingsPanel({
  config,
  onChangeConfig,
  format,
  formatOptions,
  onChangeFormatOptions,
}: PrivacySettingsPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [regexLabel, setRegexLabel] = useState('');
  const [regexPattern, setRegexPattern] = useState('');
  const [regexError, setRegexError] = useState<string | null>(null);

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
      setRegexError('Indica una etiqueta y un patrón de expresión regular.');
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

  const activeCount = BUILTIN_DETECTORS.filter((d) => config[d.key]).length;

  return (
    <section
      aria-label="Configuración de detectores y formato"
      className="border-t border-[#D8E0EB] bg-white"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className="flex w-full items-center justify-between py-3 text-left text-sm font-medium text-[#132238] hover:text-[#1B56B8]"
        >
          <span>
            Configuración de detectores ({activeCount} de {BUILTIN_DETECTORS.length} integrados
            {config.custom_rules.length > 0
              ? `, ${config.custom_rules.length} ${
                  config.custom_rules.length === 1 ? 'regla propia' : 'reglas propias'
                }`
              : ''}
            )
          </span>
          <span className="text-xs text-[#52627A]">{isOpen ? 'Ocultar' : 'Configurar'}</span>
        </button>

        {isOpen && (
          <div className="grid gap-6 border-t border-[#D8E0EB] py-5 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-6">
              <h3 className="text-xs font-semibold text-[#132238]">Detectores integrados</h3>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {BUILTIN_DETECTORS.map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-start gap-2.5 rounded border border-[#D8E0EB] bg-[#F5F7FA]/50 p-2.5 hover:border-[#1B56B8]/50"
                  >
                    <input
                      type="checkbox"
                      checked={config[item.key]}
                      onChange={() => toggleDetector(item.key)}
                      className="mt-0.5 h-4 w-4 accent-[#1B56B8]"
                    />
                    <span className="text-xs">
                      <span className="block font-medium text-[#132238]">{item.label}</span>
                      <span className="block text-[#52627A]">{item.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-4 lg:col-span-6">
              <div>
                <h3 className="text-xs font-semibold text-[#132238]">
                  Regla personalizada con expresión regular (Rust lineal, inmune a ReDoS)
                </h3>
                <form onSubmit={handleAddRegexRule} className="mt-2 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={regexLabel}
                    onChange={(e) => setRegexLabel(e.target.value)}
                    placeholder="Etiqueta (ej. TICKET)"
                    aria-label="Etiqueta de regla personalizada"
                    className="w-36 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs text-[#132238]"
                  />
                  <input
                    type="text"
                    value={regexPattern}
                    onChange={(e) => setRegexPattern(e.target.value)}
                    placeholder="Patrón (ej. CASE-\\d{6})"
                    aria-label="Patrón regex personalizado"
                    className="font-doc min-w-48 flex-1 rounded border border-[#D8E0EB] bg-white px-2.5 py-1.5 text-xs text-[#132238]"
                  />
                  <button
                    type="submit"
                    className="rounded border border-[#132238] bg-[#132238] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1B56B8] hover:border-[#1B56B8]"
                  >
                    Añadir regla
                  </button>
                </form>
                {regexError && <p className="mt-1 text-xs text-[#B42318]">{regexError}</p>}
              </div>

              {config.custom_rules.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-medium text-[#52627A]">Reglas y términos activos</h4>
                  <ul className="flex flex-wrap gap-2">
                    {config.custom_rules.map((rule, idx) => (
                      <li
                        key={`${rule.name}-${idx}`}
                        className="inline-flex items-center gap-2 rounded border border-[#D8E0EB] bg-[#F5F7FA] px-2.5 py-1 text-xs text-[#132238]"
                      >
                        <span className="font-medium">
                          {rule.kind === 'literal' ? `Término: "${rule.term}"` : `Regex ${rule.name}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCustomRule(idx)}
                          aria-label={`Eliminar regla ${rule.name}`}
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
                    Opciones del formato {format.toUpperCase()}
                  </h3>
                  {format === 'csv' && (
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
                      <label className="flex items-center gap-2">
                        <span className="text-[#52627A]">Delimitador:</span>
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
                          <option value="auto">Automático</option>
                          <option value="44">Coma (,)</option>
                          <option value="59">Punto y coma (;)</option>
                          <option value="9">Tabulador (TSV)</option>
                          <option value="124">Barra vertical (|)</option>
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
                        <span>Primera fila es encabezado (sin redactar)</span>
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
                        <span>Formatear salida con sangría legible</span>
                      </label>
                    </div>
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
