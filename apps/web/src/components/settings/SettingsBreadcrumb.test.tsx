import { getTranslationsSnapshot, GTProvider, initializeGT } from "gt-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import chinese from "../../i18n/translations/zh.json";
import { SettingsBreadcrumb } from "./SettingsBreadcrumb";

async function renderBreadcrumb(locale: "en" | "zh") {
  initializeGT({
    defaultLocale: "en",
    locales: ["en", "zh"],
    loadTranslations: async (locale) => (locale === "zh" ? chinese : {}),
  });
  const translations = await getTranslationsSnapshot(locale);
  return renderToStaticMarkup(
    <GTProvider locale={locale} translations={translations}>
      <SettingsBreadcrumb pathname="/settings/appearance" />
    </GTProvider>,
  );
}

describe("SettingsBreadcrumb", () => {
  it("renders the settings breadcrumb in Simplified Chinese", async () => {
    const markup = await renderBreadcrumb("zh");

    expect(markup).toContain('aria-label="设置导航路径"');
    expect(markup).toContain("设置");
    expect(markup).toContain("外观");
  });

  it("keeps the existing English copy", async () => {
    const markup = await renderBreadcrumb("en");

    expect(markup).toContain('aria-label="Settings breadcrumb"');
    expect(markup).toContain("Settings");
    expect(markup).toContain("Appearance");
  });
});
