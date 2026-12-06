import { ensureClientSettingsHydrated, persistClientSettingsPatch } from "../src/hooks/useSettings";
import { startI18n, whenLocaleReady } from "../src/i18n/runtime";

let runtimeStarted = false;

async function applyLanguage(language: string): Promise<void> {
  // The app writes the language setting and the runtime follows it through its subscription; no
  // persistence, so a test never touches saved preferences.
  await persistClientSettingsPatch({ language }, async () => {});
}

/**
 * Points the app's real i18n runtime at `language` before the first render. Browser tests run on
 * the host machine's locale, so a test that asserts copy has to name the language itself.
 *
 * Render the app's `I18nProvider` with `render(ui, { locale: false })`: GT renders one language per
 * provider, and the app provider must be the only one so a switch reaches every component.
 */
export async function startAppLanguage(language: string): Promise<void> {
  await ensureClientSettingsHydrated();
  await applyLanguage(language);
  if (!runtimeStarted) {
    runtimeStarted = true;
    startI18n();
  }
  await whenLocaleReady();
}

/**
 * Switches the app's UI language the way the settings picker does: the runtime re-resolves the
 * locale, GT loads that catalog, and the app provider re-renders in it. Awaiting the catalog means
 * the assertions right after this see the new language.
 */
export async function switchAppLanguage(language: string): Promise<void> {
  await applyLanguage(language);
  await whenLocaleReady();
}
