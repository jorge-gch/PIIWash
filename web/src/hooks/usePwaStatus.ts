import { useCallback, useEffect, useRef, useState } from 'react';
import { clearCachedModels, countCachedModelEntries } from '../pwa/cachePolicy';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface UsePwaStatusResult {
  isOnline: boolean;
  canInstall: boolean;
  updateAvailable: boolean;
  cachedModelFiles: number;
  promptInstall: () => Promise<void>;
  applyUpdate: () => void;
  refreshModelCache: () => Promise<void>;
  clearModelCache: () => Promise<void>;
}

export function usePwaStatus(): UsePwaStatusResult {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [canInstall, setCanInstall] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [cachedModelFiles, setCachedModelFiles] = useState(0);

  const installPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const userTriggeredUpdateRef = useRef(false);

  const refreshModelCache = useCallback(async () => {
    const count = await countCachedModelEntries();
    setCachedModelFiles(count);
  }, []);

  const clearModelCache = useCallback(async () => {
    await clearCachedModels();
    setCachedModelFiles(0);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      installPromptRef.current = event as BeforeInstallPromptEvent;
      setCanInstall(true);
    };

    const handleAppInstalled = () => {
      installPromptRef.current = null;
      setCanInstall(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    void countCachedModelEntries().then(setCachedModelFiles);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      return;
    }

    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    const handleControllerChange = () => {
      // Never force-reload on first visit (`clients.claim()`) or unsolicited cross-tab updates,
      // which would silently wipe an active in-memory reversible session map.
      if (!hadController || !userTriggeredUpdateRef.current || reloading) return;
      reloading = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (registration.waiting) {
          waitingWorkerRef.current = registration.waiting;
          setUpdateAvailable(true);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorkerRef.current = installing;
              setUpdateAvailable(true);
            }
          });
        });
      })
      .catch(() => {
        // Registration can fail on insecure origins or restricted browsers; app still works normally.
      });

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    const deferred = installPromptRef.current;
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    if (choice.outcome === 'accepted') {
      installPromptRef.current = null;
      setCanInstall(false);
    }
  }, []);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      userTriggeredUpdateRef.current = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  }, []);

  return {
    isOnline,
    canInstall,
    updateAvailable,
    cachedModelFiles,
    promptInstall,
    applyUpdate,
    refreshModelCache,
    clearModelCache,
  };
}
