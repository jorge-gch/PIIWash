import { useI18n } from '../i18n/useI18n';
import type { UsePwaStatusResult } from '../hooks/usePwaStatus';
import type { EngineStatus } from '../types/piiwash';

export type ActiveTab = 'anonymize' | 'rehydrate';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  status: EngineStatus | null;
  isBusy: boolean;
  pwa: Pick<
    UsePwaStatusResult,
    'isOnline' | 'canInstall' | 'updateAvailable' | 'promptInstall' | 'applyUpdate'
  >;
  onClearSession: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  status,
  isBusy,
  pwa,
  onClearSession,
}: TopBarProps) {
  const { locale, setLocale, t } = useI18n();

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      event.preventDefault();
      const nextTab: ActiveTab =
        event.key === 'Home'
          ? 'anonymize'
          : event.key === 'End'
            ? 'rehydrate'
            : activeTab === 'anonymize'
              ? 'rehydrate'
              : 'anonymize';
      onSelectTab(nextTab);
      const nextBtn = event.currentTarget.querySelector<HTMLButtonElement>(`#tab-${nextTab}`);
      nextBtn?.focus();
    }
  };

  return (
    <header className="border-b border-[#D8E0EB] bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5 sm:px-8">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#132238] bg-[#132238] text-white"
            >
              <svg viewBox="0 0 20 20" className="h-4 w-4 fill-current">
                <rect x="2" y="4" width="16" height="3" rx="0.5" />
                <rect x="2" y="9" width="10" height="3" rx="0.5" opacity="0.55" />
                <rect x="2" y="14" width="13" height="2" rx="0.5" />
              </svg>
            </span>
            <div>
              <h1 className="text-base font-semibold leading-tight tracking-tight text-[#132238]">
                PIIWash
              </h1>
              <p className="text-xs text-[#52627A]">
                {status ? t.topBar.engineReady(status.version) : t.topBar.engineLoading}
              </p>
            </div>
          </div>

          <nav aria-label={t.topBar.navAria}>
            <div
              role="tablist"
              aria-label={t.topBar.navAria}
              onKeyDown={handleTabKeyDown}
              className="flex items-center gap-1"
            >
              <button
                id="tab-anonymize"
                type="button"
                role="tab"
                aria-selected={activeTab === 'anonymize'}
                aria-controls="panel-workspace"
                tabIndex={activeTab === 'anonymize' ? 0 : -1}
                onClick={() => onSelectTab('anonymize')}
                className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
                  activeTab === 'anonymize'
                    ? 'bg-[#132238] text-white'
                    : 'text-[#52627A] hover:bg-[#F5F7FA] hover:text-[#132238]'
                }`}
              >
                {t.topBar.tabAnonymize}
              </button>
              <button
                id="tab-rehydrate"
                type="button"
                role="tab"
                aria-selected={activeTab === 'rehydrate'}
                aria-controls="panel-workspace"
                tabIndex={activeTab === 'rehydrate' ? 0 : -1}
                onClick={() => onSelectTab('rehydrate')}
                className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
                  activeTab === 'rehydrate'
                    ? 'bg-[#132238] text-white'
                    : 'text-[#52627A] hover:bg-[#F5F7FA] hover:text-[#132238]'
                }`}
              >
                {t.topBar.tabRehydrate}
                {status?.hasSession && (
                  <span
                    className={`ml-2 inline-flex items-center rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                      activeTab === 'rehydrate'
                        ? 'bg-white/20 text-white'
                        : 'bg-[#1B56B8]/15 text-[#1B56B8]'
                    }`}
                  >
                    {status.sessionEntryCount}
                  </span>
                )}
              </button>
            </div>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {!pwa.isOnline && (
            <span
              role="status"
              className="rounded border border-[#1B56B8]/30 bg-[#1B56B8]/10 px-2.5 py-1 font-medium text-[#10387A]"
            >
              {t.topBar.offlineBadge}
            </span>
          )}

          {pwa.canInstall && (
            <button
              type="button"
              onClick={() => void pwa.promptInstall()}
              className="rounded border border-[#132238]/30 bg-white px-2.5 py-1 font-medium text-[#132238] hover:border-[#132238]"
            >
              {t.topBar.installApp}
            </button>
          )}

          {pwa.updateAvailable && (
            <button
              type="button"
              onClick={pwa.applyUpdate}
              className="rounded bg-[#1B56B8] px-2.5 py-1 font-medium text-white hover:bg-[#154596]"
            >
              {t.topBar.updateVersion}
            </button>
          )}

          {isBusy && (
            <span className="font-medium text-[#1B56B8]" role="status">
              {t.topBar.processing}
            </span>
          )}

          <div
            role="group"
            aria-label={t.topBar.languageSwitcherAria}
            className="inline-flex rounded border border-[#D8E0EB] bg-[#F5F7FA] p-0.5"
          >
            <button
              type="button"
              aria-pressed={locale === 'es'}
              onClick={() => setLocale('es')}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                locale === 'es'
                  ? 'bg-white text-[#132238] shadow-xs'
                  : 'text-[#52627A] hover:text-[#132238]'
              }`}
            >
              ES
            </button>
            <button
              type="button"
              aria-pressed={locale === 'en'}
              onClick={() => setLocale('en')}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                locale === 'en'
                  ? 'bg-white text-[#132238] shadow-xs'
                  : 'text-[#52627A] hover:text-[#132238]'
              }`}
            >
              EN
            </button>
          </div>

          <div className="flex items-center gap-2 border-l border-[#D8E0EB] pl-3">
            <span className="text-[#52627A]">
              {status?.hasSession
                ? t.topBar.sessionCount(status.sessionEntryCount)
                : t.topBar.noActiveSession}
            </span>
            {status?.hasSession && (
              <button
                type="button"
                onClick={onClearSession}
                disabled={isBusy}
                className="rounded border border-[#B42318]/40 px-2.5 py-1 font-medium text-[#B42318] hover:bg-[#B42318] hover:text-white disabled:opacity-50"
              >
                {t.topBar.clearSession}
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
