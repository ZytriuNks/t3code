import { RegistryContext } from "@effect/atom-react";
import { ACP_REGISTRY_MAX_AGENTS } from "@t3tools/contracts/acpRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { ENVIRONMENT_ID } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { I18nProvider } from "../../i18n/I18nProvider";
import { serverEnvironment } from "../../state/server";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";

describe("add provider dialog language switching", () => {
  it("translates the wizard and its ACP Registry search step", async () => {
    await startAppLanguage("en");
    using fixture = settingsEnvironment();
    using search = vi
      .spyOn(serverEnvironment, "searchAcpRegistry")
      .mockReturnValue(Atom.make(AsyncResult.success({ agents: [] })));
    await using _screen = await render(
      <RegistryContext value={fixture.registry}>
        <I18nProvider>
          <AddProviderInstanceDialog
            open
            environmentId={ENVIRONMENT_ID}
            environmentLabel="Laptop"
            onOpenChange={() => undefined}
          />
        </I18nProvider>
      </RegistryContext>,
      { locale: false },
    );
    await expect
      .element(page.getByRole("heading", { name: "Add provider", exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Set up manually", exact: true }))
      .toBeVisible();
    const registry = page.getByRole("region", { name: "More agents", exact: true });
    const input = registry.getByRole("searchbox", { name: "Search ACP Registry" });
    await expect.element(input).toBeVisible();
    const field = input.element();
    await expect
      .element(registry.getByText("No compatible agents found", { exact: true }))
      .toBeVisible();
    expect(search).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      input: { query: "", limit: ACP_REGISTRY_MAX_AGENTS },
    });
    await switchAppLanguage("zh-CN");
    await expect
      .element(page.getByRole("heading", { name: "添加提供方", exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText("在 Laptop 上添加账户或配置提供方。", { exact: true }))
      .toBeVisible();
    const translated = page.getByRole("region", { name: "更多智能体", exact: true });
    await expect
      .element(translated.getByRole("button", { name: "手动设置", exact: true }))
      .toBeVisible();
    await expect
      .element(
        translated.getByText("来自 ACP Registry 的智能体，这是一份开放的编程智能体列表。", {
          exact: true,
        }),
      )
      .toBeVisible();
    expect(translated.getByRole("searchbox", { name: "搜索 ACP Registry" }).element()).toBe(field);
    await expect.element(translated.getByText("未找到兼容的智能体", { exact: true })).toBeVisible();
    await expect
      .element(page.getByText("Set up manually", { exact: true }))
      .not.toBeInTheDocument();
  });
});
