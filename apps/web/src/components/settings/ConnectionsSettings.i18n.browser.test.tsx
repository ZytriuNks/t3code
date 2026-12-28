import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render } from "../../../test/render";
import { I18nProvider } from "../../i18n/I18nProvider";
import { serverEnvironment } from "../../state/server";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";

describe("Connections settings language switching", () => {
  it("updates the connection page and open pairing dialog when the language changes", async () => {
    using _updates = vi
      .spyOn(serverEnvironment, "updateStateAtom")
      .mockReturnValue(Atom.make({ status: "idle" }));
    await startAppLanguage("en");
    using fixture = settingsEnvironment();
    await using screen = await render(
      <RegistryContext value={fixture.registry}>
        <I18nProvider>
          <SettingsScopeProvider search={{}} onChange={() => {}}>
            <ConnectionsSettings view="access" />
            <ConnectionsSettings view="environments" />
          </SettingsScopeProvider>
        </I18nProvider>
      </RegistryContext>,
      { locale: false },
    );
    await expect.element(screen.getByText("Version", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "Environments", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Add environment", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "Clients", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText("No authorized clients.", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "Create link", exact: true }).click();
    await expect
      .element(page.getByRole("heading", { name: "Create pairing link", exact: true }))
      .toBeVisible();
    const dialog = page.getByRole("dialog");
    const openDialog = dialog.element();
    await switchAppLanguage("zh-CN");
    await expect
      .element(dialog.getByRole("heading", { name: "创建配对链接", exact: true }))
      .toBeVisible();
    expect(dialog.element()).toBe(openDialog);
    await expect.element(dialog.getByRole("textbox", { name: "客户端名称（可选）" })).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "只读", exact: true })).toBeVisible();
    for (const permission of ["查看环境", "更改环境设置", "管理提供方", "读取文件", "写入文件"]) {
      await expect.element(dialog.getByText(permission, { exact: true })).toBeVisible();
    }
    await userEvent.keyboard("{Escape}");
    for (const text of ["版本", "网络访问"]) {
      await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
    }
    await expect.element(screen.getByRole("heading", { name: "环境", exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "添加环境", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "客户端", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText("没有已授权的客户端。", { exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toContain("No authorized clients.");
    expect(screen.container.textContent).not.toContain("Authorized clients");
  });
});
