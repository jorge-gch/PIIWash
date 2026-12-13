import { useEffect, useState, type ReactNode } from 'react';
import { TRANSLATIONS, detectInitialLocale, type Locale } from './translations';
import { I18nContext } from './useI18n';

interface I18nProviderProps {
  initialLocale?: Locale;
  children: ReactNode;
}

/**
 * Provides typed ES/EN localization in memory only (zero `localStorage` usage).
 */
export function I18nProvider({ initialLocale, children }: I18nProviderProps) {
  const [locale, setLocale] = useState<Locale>(() => initialLocale ?? detectInitialLocale());
  const t = TRANSLATIONS[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t.docTitle;
  }, [locale, t.docTitle]);

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>{children}</I18nContext.Provider>
  );
}
