import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";

vi.mock("./SettingsScopeContext", async (original) => ({
  ...(await original<typeof import("./SettingsScopeContext")>()),
  useSettingsScope: () => ({
    scope: { kind: "unavailable", message: "Hidden by the current selection", environmentIds: [] },
    environments: [],
    connectedEnvironments: [],
    environment: null,
    targets: [],
    target: null,
  }),
}));

import { I18nProvider } from "../../i18n/I18nProvider";
import { ScheduledTasksSettings } from "./ScheduledTasksSettings";

describe("Scheduled tasks panel localization", () => {
  it("renders the create action and unavailable selection in Simplified Chinese", async () => {
    await startAppLanguage("zh-CN");
    await using screen = await render(
      <I18nProvider>
        <ScheduledTasksSettings />
      </I18nProvider>,
      { locale: false },
    );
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
    await using screen = await render(
      <I18nProvider>
        <ScheduledTasksSettings />
      </I18nProvider>,
      { locale: false },
    );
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
