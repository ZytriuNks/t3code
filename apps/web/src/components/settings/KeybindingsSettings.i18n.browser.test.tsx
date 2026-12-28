import { RegistryContext } from "@effect/atom-react";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { userEvent } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";
import { SettingsScopeProvider } from "./SettingsScopeContext";

import { I18nProvider } from "../../i18n/I18nProvider";
import { KeybindingsSettingsPanel } from "./KeybindingsSettings";

function panel({ registry }: ReturnType<typeof settingsEnvironment>) {
  return (
    <RegistryContext value={registry}>
      <I18nProvider>
        <SettingsScopeProvider search={{}} onChange={() => {}}>
          <KeybindingsSettingsPanel />
        </SettingsScopeProvider>
      </I18nProvider>
    </RegistryContext>
  );
}

describe("Keybindings panel localization", () => {
  it("renders actions and filters by localized command labels", async () => {
    await startAppLanguage("zh-CN");
    using fixture = settingsEnvironment();
    await using screen = await render(panel(fixture), { locale: false });
    await expect.element(screen.getByRole("heading", { name: "快捷键" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "添加快捷键" })).toBeVisible();
    await expect.element(screen.getByText("侧边栏：切换显示", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("预览：聚焦 URL", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "打开 keybindings.json" }))
      .toBeVisible();
    await userEvent.type(screen.getByRole("searchbox", { name: "搜索快捷键" }), "侧边栏");
    await expect.element(screen.getByText("侧边栏：切换显示", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("预览：聚焦 URL", { exact: true }))
      .not.toBeInTheDocument();
  });

  it("follows a language change without remounting", async () => {
    await startAppLanguage("zh-CN");
    using fixture = settingsEnvironment();
    await using screen = await render(panel(fixture), { locale: false });
    const search = screen.getByRole("searchbox", { name: "搜索快捷键" }).element();
    await switchAppLanguage("en");
    await expect.element(screen.getByRole("heading", { name: "Keybindings" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Add keybinding" })).toBeVisible();
    await expect.element(screen.getByText("Sidebar: Toggle", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Preview: Focus URL", { exact: true })).toBeVisible();
    expect(screen.getByRole("searchbox", { name: "Search keybindings" }).element()).toBe(search);
    await expect
      .element(screen.getByRole("searchbox", { name: "Search keybindings" }))
      .toBeVisible();
  });
});
