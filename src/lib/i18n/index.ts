import { create } from 'zustand';

import de from './de.json';
import en from './en.json';
import es from './es.json';
import fr from './fr.json';
import ja from './ja.json';
import ko from './ko.json';

export const languages = {
  'zh-CN': '简体中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
};

export type Language = keyof typeof languages;
export type Message = keyof typeof en;
export const catalogs: Record<Exclude<Language, 'zh-CN'>, typeof en> = { en, ja, ko, es, fr, de };
const storageKey = 'workspace-plus.language';

export function isLanguage(value: string | null): value is Language {
  return value !== null && Object.hasOwn(languages, value);
}

function readLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (isLanguage(saved)) return saved;
  } catch {
    // Keep the original interface available when WebView storage is disabled.
  }
  return 'zh-CN';
}

function translator(language: Language) {
  return (message: Message, value?: string | number): string => {
    const text = language === 'zh-CN' ? message : catalogs[language][message];
    return value === undefined ? text : text.replace('{value}', () => String(value));
  };
}

function preference(language: Language) {
  return { language, t: translator(language) };
}

const usePreference = create(() => preference(readLanguage()));

export const useLanguage = () => usePreference(state => state.language);
export const useTranslation = () => usePreference(state => state.t);
export const currentLanguage = () => usePreference.getState().language;
export const translate = (message: Message, value?: string | number) => usePreference.getState().t(message, value);

export function setLanguage(language: Language) {
  localStorage.setItem(storageKey, language);
  usePreference.setState(preference(language));
}

if (typeof window !== 'undefined') {
  document.documentElement.lang = currentLanguage();
  usePreference.subscribe(({ language }) => {
    document.documentElement.lang = language;
  });

  // Menu search runs in a separate webview which can stay hidden between uses.
  function syncLanguage() {
    const language = readLanguage();
    if (language !== currentLanguage()) usePreference.setState(preference(language));
  }
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) syncLanguage();
  });
  window.addEventListener('focus', syncLanguage);
}
