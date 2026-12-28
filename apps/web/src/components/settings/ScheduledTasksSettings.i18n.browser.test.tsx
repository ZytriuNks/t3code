import { RegistryContext } from "@effect/atom-react";
import { describe, expect, it } from "vite-plus/test";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";

import { SettingsScopeProvider } from "./SettingsScopeContext";

import { I18nProvider } from "../../i18n/I18nProvider";
import { ScheduledTasksSettings } from "./ScheduledTasksSettings";

function renderUnavailable({ registry }: ReturnType<typeof settingsEnvironment>) {
  return render(
    <RegistryContext value={registry}>
      <I18nProvider>
        <SettingsScopeProvider search={{ machine: "removed-machine" }} onChange={() => {}}>
          <ScheduledTasksSettings />
        </SettingsScopeProvider>
      </I18nProvider>
    </RegistryContext>,
    { locale: false },
  );
}

describe("Scheduled tasks panel localization", () => {
  it("renders the create action and unavailable selection in Simplified Chinese", async () => {
    await startAppLanguage("zh-CN");
    using fixture = settingsEnvironment();
    await using screen = await renderUnavailable(fixture);
    await expect
      .element(screen.getByRole("heading", { name: "定时任务", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "新建任务", exact: true }))
      .toBeDisabled();
    await expect
      .element(screen.getByRole("heading", { name: "所选内容不可用", exact: true }))
      .toBeVisible();
  });

  it("follows a language change without remounting", async () => {
    await startAppLanguage("zh-CN");
    using fixture = settingsEnvironment();
    await using screen = await renderUnavailable(fixture);
    await expect
      .element(screen.getByRole("heading", { name: "定时任务", exact: true }))
      .toBeVisible();
    await switchAppLanguage("en");
    await expect
      .element(screen.getByRole("heading", { name: "Scheduled tasks", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "New task", exact: true }))
      .toBeDisabled();
  });
});
