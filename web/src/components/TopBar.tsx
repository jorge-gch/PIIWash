import type { EngineStatus } from '../types/piiwash';

export type ActiveTab = 'anonymize' | 'rehydrate';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  status: EngineStatus | null;
  isBusy: boolean;
  onClearSession: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  status,
  isBusy,
  onClearSession,
}: TopBarProps) {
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
                {status
                  ? `Motor local WebAssembly v${status.version} (sin servidor)`
                  : 'Cargando motor local WebAssembly...'}
              </p>
            </div>
          </div>

          <nav aria-label="Vistas principales" role="tablist" className="flex items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'anonymize'}
              onClick={() => onSelectTab('anonymize')}
              className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
                activeTab === 'anonymize'
                  ? 'bg-[#132238] text-white'
                  : 'text-[#52627A] hover:bg-[#F5F7FA] hover:text-[#132238]'
              }`}
            >
              Anonimizar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'rehydrate'}
              onClick={() => onSelectTab('rehydrate')}
              className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
                activeTab === 'rehydrate'
                  ? 'bg-[#132238] text-white'
                  : 'text-[#52627A] hover:bg-[#F5F7FA] hover:text-[#132238]'
              }`}
            >
              Rehidratar
              {status?.hasSession && (
                <span className="ml-2 inline-flex items-center rounded bg-[#1B56B8]/15 px-1.5 py-0.5 text-xs font-semibold text-[#1B56B8]">
                  {status.sessionEntryCount}
                </span>
              )}
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-3 text-xs">
          {isBusy && (
            <span className="text-[#1B56B8] font-medium" role="status">
              Procesando localmente...
            </span>
          )}
          <div className="flex items-center gap-2 border-l border-[#D8E0EB] pl-3">
            <span className="text-[#52627A]">
              {status?.hasSession
                ? `Sesión en memoria: ${status.sessionEntryCount} ${
                    status.sessionEntryCount === 1 ? 'entidad' : 'entidades'
                  }`
                : 'Sin sesión activa en memoria'}
            </span>
            {status?.hasSession && (
              <button
                type="button"
                onClick={onClearSession}
                disabled={isBusy}
                className="rounded border border-[#B42318]/40 px-2.5 py-1 font-medium text-[#B42318] hover:bg-[#B42318] hover:text-white disabled:opacity-50"
              >
                Limpiar sesión
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
