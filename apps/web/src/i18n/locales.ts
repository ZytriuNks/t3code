import { resolveLocale } from "@t3tools/client-runtime/locales";

import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, ...gtConfig.locales];

// Older fork clients persisted zh-CN rather than the GT catalog name.
export function canonicalizeWebLanguage(language: string): string {
  return language === "zh-CN" ? "zh" : language;
}

export function resolveWebLocaleSelection(language: string, browserLocales: ReadonlyArray<string>) {
  const selected = canonicalizeWebLanguage(language);
  const catalogLocale = resolveLocale(selected, browserLocales, SUPPORTED_LOCALES, DEFAULT_LOCALE);
  // Undefined formats with the host locale: "system", and English over a regional English browser.
  const keepEnglishRegion =
    language === DEFAULT_LOCALE && /^en(?:-|$)/i.test(browserLocales[0] ?? "");
  const formattingLocale = selected === catalogLocale && !keepEnglishRegion ? language : undefined;
  return { catalogLocale, formattingLocale };
}
