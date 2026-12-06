export type AppLanguage = "en" | "zh-CN";

function isSimplifiedChineseLocale(locale: string | null | undefined): boolean {
  const normalized = locale?.trim().replaceAll("_", "-").toLowerCase();
  if (!normalized) return false;

  return (
    normalized === "zh" ||
    normalized === "zh-cn" ||
    normalized.startsWith("zh-cn-") ||
    normalized === "zh-sg" ||
    normalized.startsWith("zh-sg-") ||
    normalized === "zh-hans" ||
    normalized.startsWith("zh-hans-")
  );
}

export function resolveAppLanguage(
  preference: string,
  systemLocale: string | null | undefined,
): AppLanguage {
  if (preference !== "system") return isSimplifiedChineseLocale(preference) ? "zh-CN" : "en";
  return isSimplifiedChineseLocale(systemLocale) ? "zh-CN" : "en";
}

/** English and Simplified Chinese read the fork's legacy copy; other locales read GT. */
export function isLegacyCopyLocale(locale: string | null | undefined): boolean {
  const normalized = locale?.trim().replaceAll("_", "-").toLowerCase() ?? "";
  return normalized === "en" || normalized.startsWith("en-") || isSimplifiedChineseLocale(locale);
}

export function resolveSystemLocale({
  desktopLocale,
  browserLanguages,
}: {
  readonly desktopLocale: string | null | undefined;
  readonly browserLanguages: ReadonlyArray<string>;
}): string | null {
  const hostLocale = desktopLocale?.trim();
  if (hostLocale) return hostLocale;

  return browserLanguages.find((locale) => locale.trim().length > 0) ?? null;
}
