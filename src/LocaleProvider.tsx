import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { initialLanguage, localeTools, type Language } from './i18n';

const storageKey = 'savou.language.v1';
type Locale = ReturnType<typeof localeTools> & {
  language: Language;
  chooseLanguage: (language: Language) => void;
  languageReady: boolean;
};
const Context = createContext<Locale | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>('en');
  const [languageReady, setReady] = useState(false);
  const storageQueue = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    const preferred = getLocales().map(({ languageTag }) => languageTag);
    void AsyncStorage.getItem(storageKey).catch(() => null).then((saved) => {
      if (active) {
        setLanguage(initialLanguage(saved, preferred));
        setReady(true);
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.documentElement.lang = language;
  }, [language]);

  const locale = useMemo<Locale>(() => ({
    ...localeTools(language),
    language,
    languageReady,
    chooseLanguage(next) {
      setLanguage(next);
      storageQueue.current = storageQueue.current
        .then(() => AsyncStorage.setItem(storageKey, next))
        .catch(() => {});
    },
  }), [language, languageReady]);

  return <Context.Provider value={locale}>{children}</Context.Provider>;
}

export function useLocale(): Locale {
  const locale = useContext(Context);
  if (!locale) throw new Error('Savou requires LocaleProvider.');
  return locale;
}
