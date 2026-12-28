import { RegistryContext } from "@effect/atom-react";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { ENVIRONMENT_ID } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { I18nProvider } from "../../i18n/I18nProvider";
import { ProjectDefaultsSettings, WorktreeSubmodulesRow } from "./ProjectDefaultsSettings";

describe("Default permissions localization", () => {
  it("translates the permission picker and its options without remounting", async () => {
    await startAppLanguage("en");
    using fixture = settingsEnvironment();
    const view = (children: React.ReactNode) => (
      <RegistryContext value={fixture.registry}>
        <I18nProvider>
          <SettingsScopeProvider search={{ machine: ENVIRONMENT_ID }} onChange={() => {}}>
            {children}
          </SettingsScopeProvider>
        </I18nProvider>
      </RegistryContext>
    );
    await using screen = await render(view(<ProjectDefaultsSettings category="general" />), {
      locale: false,
    });
    await expect
      .element(screen.getByRole("heading", { name: "Permissions", exact: true }))
      .toBeVisible();
    const trigger = screen.getByRole("combobox", { name: "Default permissions" });
    await expect.element(trigger).toHaveTextContent("Full access");
    await expect.element(trigger).toBeEnabled();
    await trigger.click();
    await expect.element(page.getByRole("option", { name: /Supervised/ })).toBeVisible();
    await expect
      .element(page.getByText("Ask before commands and file changes.", { exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByRole("heading", { name: "权限", exact: true })).toBeVisible();
    const translatedTrigger = screen.getByRole("combobox", { name: "默认权限" });
    await expect.element(translatedTrigger).toHaveTextContent("完全访问");
    await translatedTrigger.click();
    await expect.element(page.getByRole("option", { name: /需审批/ })).toBeVisible();
    await expect
      .element(page.getByText("执行命令和修改文件前询问。", { exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("Full access", { exact: true })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await screen.getByRole("combobox", { name: "默认工作区" }).click();
    await expect
      .element(page.getByRole("option", { name: "当前工作副本", exact: true }))
      .toBeVisible();
    await expect.element(page.getByRole("option", { name: "新工作树", exact: true })).toBeVisible();
    // The submodules picker lives on the Worktrees page, not in the new-thread defaults.
    await userEvent.keyboard("{Escape}");
    await using submodulesScreen = await render(view(<WorktreeSubmodulesRow />), { locale: false });
    await submodulesScreen.getByRole("combobox", { name: "工作树子模块" }).click();
    await expect.element(page.getByRole("option", { name: "递归", exact: true })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "仅顶层", exact: true })).toBeVisible();
  });
});
