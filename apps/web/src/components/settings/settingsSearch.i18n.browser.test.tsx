import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { makeServerConfig } from "../../../test/serverConfig";
import { RegistryContext } from "@effect/atom-react";
import { getMessages } from "gt-react";
import { describe, expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { startAppLanguage } from "../../../test/appLocale";
import { I18nProvider } from "../../i18n/I18nProvider";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { ChatSettingsPanel } from "./SettingsPanels";
import { searchSettings } from "./settingsSearch";

describe("response streaming setting localization", () => {
  it.each([
    ["en", "Response streaming"],
    ["zh-CN", "响应流式传输"],
    ["de", "Antwort-Streaming"],
  ] as const)(
    "uses the %s title and aria-label on the chat settings panel",
    async (locale, label) => {
      await startAppLanguage(locale);
      using fixture = settingsEnvironment({
        serverConfig: makeServerConfig([], false, { responseStreamingMode: "turn" }),
      });
      await using screen = await render(
        <RegistryContext value={fixture.registry}>
          <I18nProvider>
            <SettingsScopeProvider search={{}} onChange={() => {}}>
              <ChatSettingsPanel />
            </SettingsScopeProvider>
          </I18nProvider>
        </RegistryContext>,
        { locale: false },
      );
      await expect.element(screen.getByRole("heading", { name: label, exact: true })).toBeVisible();
      await expect
        .element(screen.getByRole("combobox", { name: label, exact: true }))
        .toBeVisible();
      if (locale === "de") {
        const matches = searchSettings("gepuffert", undefined, await getMessages());
        expect(matches.map((item) => item.id)).toContain("response-streaming");
        await expect
          .element(
            screen.getByRole("button", { name: "Antwort-Streaming auf Standard zurücksetzen" }),
          )
          .toBeVisible();
      }
    },
  );
});
