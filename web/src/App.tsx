import { useEffect, useState } from 'react';
import { AnonymizeWorkspace } from './components/AnonymizeWorkspace';
import { RehydrateWorkspace } from './components/RehydrateWorkspace';
import { TopBar, type ActiveTab } from './components/TopBar';
import { I18nProvider } from './i18n/I18nContext';
import { useI18n } from './i18n/useI18n';
import type { Locale } from './i18n/translations';
import { useLocalNer } from './hooks/useLocalNer';
import { usePiiWashEngine, type PiiWashEngineApi } from './hooks/usePiiWashEngine';
import { usePwaStatus } from './hooks/usePwaStatus';
import type { LocalNerApi } from './services/nerClient';
import {
  DEFAULT_DETECTOR_CONFIG,
  DEFAULT_FORMAT_OPTIONS,
  type DetectorConfig,
  type FormatOptions,
} from './types/piiwash';

interface AppProps {
  engineClient?: PiiWashEngineApi;
  nerClient?: LocalNerApi;
  initialLocale?: Locale;
}

function AppShell({ engineClient, nerClient }: Omit<AppProps, 'initialLocale'>) {
  const { t } = useI18n();
  const engine = usePiiWashEngine(engineClient);
  const ner = useLocalNer(nerClient);
  const pwa = usePwaStatus();
  const [activeTab, setActiveTab] = useState<ActiveTab>('anonymize');
  const [config, setConfig] = useState<DetectorConfig>(DEFAULT_DETECTOR_CONFIG);
  const [formatOptions, setFormatOptions] = useState<FormatOptions>(DEFAULT_FORMAT_OPTIONS);

  const hasActiveSession = engine.status?.hasSession ?? false;
  useEffect(() => {
    if (!hasActiveSession) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasActiveSession]);

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F7FA] text-[#132238]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        status={engine.status}
        isBusy={engine.isBusy || ner.lifecycle === 'loading'}
        pwa={pwa}
        onClearSession={() => void engine.clearSession()}
      />

      {engine.initError && (
        <div
          role="alert"
          className="border-b border-[#B42318]/30 bg-[#B42318]/10 px-5 py-3 text-xs text-[#7A1811] sm:px-8"
        >
          <div className="mx-auto max-w-7xl">
            <strong>{t.initEngineErrorPrefix}</strong> {engine.initError}
          </div>
        </div>
      )}

      <main className="flex flex-1 flex-col">
        <div
          id="panel-workspace"
          role="tabpanel"
          aria-labelledby={activeTab === 'anonymize' ? 'tab-anonymize' : 'tab-rehydrate'}
          className="flex flex-1 flex-col"
        >
          {activeTab === 'anonymize' ? (
            <AnonymizeWorkspace
              engine={engine}
              ner={ner}
              cachedModelFiles={pwa.cachedModelFiles}
              onRefreshModelCache={pwa.refreshModelCache}
              onClearModelCache={pwa.clearModelCache}
              config={config}
              onChangeConfig={setConfig}
              formatOptions={formatOptions}
              onChangeFormatOptions={setFormatOptions}
              onGoToRehydrate={() => setActiveTab('rehydrate')}
            />
          ) : (
            <RehydrateWorkspace engine={engine} />
          )}
        </div>
      </main>
    </div>
  );
}

export function App({ engineClient, nerClient, initialLocale }: AppProps) {
  return (
    <I18nProvider initialLocale={initialLocale}>
      <AppShell engineClient={engineClient} nerClient={nerClient} />
    </I18nProvider>
  );
}
