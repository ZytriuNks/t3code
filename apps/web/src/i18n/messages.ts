import { decodeOptions, getReactI18nCache, gtFallback, type useMessages } from "gt-react";

import { DEFAULT_LOCALE } from "./locales";
import { THREAD_LIFECYCLE_MESSAGES } from "@t3tools/client-runtime/state/thread-lifecycle-result";
import type { AppLanguage } from "./locale";
import legacyEnglish from "./legacyCopy.en.json";
import legacyChinese from "./legacyCopy.zh-CN.json";

export const EN_MESSAGES = {
  ...THREAD_LIFECYCLE_MESSAGES.en,
  ...legacyEnglish,
};

export type MessageKey = keyof typeof EN_MESSAGES;
export type MessageValues = Readonly<Record<string, string | number>>;

export const ZH_CN_MESSAGES = {
  ...THREAD_LIFECYCLE_MESSAGES["zh-CN"],
  ...legacyChinese,
} satisfies Record<MessageKey, string>;

const MESSAGES: Record<AppLanguage, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  "zh-CN": ZH_CN_MESSAGES,
};

export function translate(
  language: AppLanguage,
  key: MessageKey,
  values: MessageValues = {},
): string {
  return MESSAGES[language][key].replaceAll(/\{([^}]+)\}/g, (placeholder, name: string) => {
    const value = values[name];
    return value === undefined ? placeholder : String(value);
  });
}

export type MessageResolver = ReturnType<typeof useMessages>;

let activeLocale = DEFAULT_LOCALE;

/** The runtime calls this once the locale's catalog is in GT's cache. */
export function setActiveLocale(locale: string): void {
  activeLocale = locale;
}

/** The UI language for Intl formatting outside React; components use GT's `useLocale()`. */
export function getActiveLocale(): string {
  return activeLocale;
}

function resolve(message: string, variables: Parameters<MessageResolver>[1] = {}): string {
  const decoded = decodeOptions(message);
  const options = typeof decoded?.$_source === "string" ? decoded : variables;
  const source = typeof decoded?.$_source === "string" ? decoded.$_source : message;
  // English never touches GT, so this also runs in unit tests where GT was never initialized.
  const target =
    activeLocale === DEFAULT_LOCALE
      ? undefined
      : getReactI18nCache().lookupTranslation(activeLocale, source, { ...options, $format: "ICU" });
  // Untranslated text is English, so it takes English plural rules.
  return typeof target === "string"
    ? gtFallback(target, { ...options, $locale: activeLocale, $_fallback: source })
    : gtFallback(source, { ...options, $locale: DEFAULT_LOCALE });
}

/**
 * Resolves a `msg()` string in the current UI language, at call time. For code outside React
 * (toasts, stores, announcements). Components use `useMessages()` so they re-render on a switch.
 */
export const m = ((message, variables) =>
  typeof message === "string" ? resolve(message, variables) : message) as MessageResolver;
