import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getProviderSummary } from "@t3tools/client-runtime/provider-status";
import { getProviderVersionAdvisoryPresentation } from "@t3tools/client-runtime/provider-update";
import { getMessages } from "gt-react";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider, type ServerProviderModel } from "@t3tools/contracts/server";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { describe, expect, it } from "vite-plus/test";

import { I18nProvider } from "../../i18n/I18nProvider";
import { providerClients } from "./providerDriverMeta";
import { ProviderInstanceDetail } from "./ProviderInstanceDetail";

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const models: ServerProviderModel[] = [
  { slug: "gpt-5", name: "GPT-5", isCustom: false, capabilities: null },
];
const liveProvider: ServerProvider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", email: "developer@example.com" },
  checkedAt: "2026-08-27T12:00:00.000Z",
  models,
  slashCommands: [],
  skills: [],
};

describe("provider instance editor language switching", () => {
  it("translates the card, its runtime form, and its models list together", async () => {
    await startAppLanguage("en");
    const ui = () => (
      <I18nProvider>
        <ProviderInstanceDetail
          instanceId={instanceId}
          instance={{ driver }}
          driverOption={providerClients.get(driver)}
          environmentId={EnvironmentId.make("local")}
          provider={liveProvider}
          readOnly={false}
          canWriteSettings
          projectOverride={undefined}
          secretSources={[]}
          account={({ keyRow }) => keyRow}
          managedRuntime={null}
          isUpdateDispatching={false}
          onRemove={undefined}
          programActions={[]}
          onRunUpdate={undefined}
          onAcceptUrlAuth={undefined}
          onUpdate={async () => true}
          hiddenModels={[]}
          favoriteModels={[]}
          modelOrder={[]}
          onHiddenModelsChange={async () => true}
          onFavoriteModelsChange={() => undefined}
          onToggleFavorite={() => undefined}
          onModelOrderChange={() => undefined}
        />
      </I18nProvider>
    );
    await using screen = await render(ui(), { locale: false });
    const displayName = screen.getByRole("textbox", { name: "Display name", exact: true });
    await expect.element(displayName).toBeVisible();
    const input = displayName.element();
    await expect.element(screen.getByText("Signed in", { exact: true })).toBeVisible();
    const email = screen.getByRole("button", { name: "Toggle account email visibility" });
    await expect.element(email).not.toHaveTextContent("developer@example.com");
    await email.click();
    await expect.element(email).toHaveTextContent("developer@example.com");
    await expect
      .element(screen.getByRole("textbox", { name: "Command", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText("Add variable", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Add custom model", { exact: true })).toBeVisible();

    await switchAppLanguage("zh-CN");

    expect(screen.getByRole("textbox", { name: "显示名称", exact: true }).element()).toBe(input);
    await expect.element(screen.getByText("已登录", { exact: true })).toBeVisible();
    const translatedEmail = screen.getByRole("button", { name: "显示或隐藏账户邮箱" });
    await expect.element(translatedEmail).toHaveTextContent("developer@example.com");
    await translatedEmail.click();
    await expect.element(translatedEmail).not.toHaveTextContent("developer@example.com");
    await expect
      .element(screen.getByRole("heading", { name: "启动设置", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "环境变量", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "添加变量", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "命令", exact: true }))
      .toHaveAttribute("placeholder", "codex");
    await expect
      .element(screen.getByRole("textbox", { name: "配置文件夹", exact: true }))
      .toHaveAttribute("placeholder", "~/.codex");
    await expect.element(screen.getByText(/CODEX_HOME/)).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "添加自定义模型", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByRole("heading", { name: "模型", exact: true })).toBeVisible();
    expect(screen.getByRole("switch", { name: /^在模型选择器中显示 / }).all()).toHaveLength(1);
    await expect
      .element(screen.getByRole("switch", { name: "在模型选择器中显示 GPT-5", exact: true }))
      .toBeChecked();
    await expect
      .element(screen.getByText("Add custom model", { exact: true }))
      .not.toBeInTheDocument();
  });
});

it("localizes compatibility and update advisory defaults", async () => {
  await startAppLanguage("zh-CN");
  const zhT = await getMessages();
  const advisory = {
    status: "behind_latest" as const,
    currentVersion: "1.0.0",
    latestVersion: "2.0.0",
    updateCommand: "npm install -g fixture@latest",
    canUpdate: true,
    checkedAt: liveProvider.checkedAt,
    message: null,
  };
  const compatibility = {
    status: "graceful" as const,
    latestVersionStatus: "supported" as const,
    message: null,
    recommendedRange: ">=1.9.0",
    recommendedVersion: null,
  };

  expect(getProviderVersionAdvisoryPresentation(advisory, compatibility, true, zhT)).toEqual({
    title: "有限支持",
    detail: "使用 >=1.9.0 以获得完整支持。",
    updateCommand: "npm install -g fixture@latest",
    emphasis: "normal",
    targetVersion: null,
  });
  expect(getProviderVersionAdvisoryPresentation(advisory, undefined, true, zhT)).toMatchObject({
    title: "有可用更新",
    detail: "v1.0.0 → v2.0.0",
  });
  expect(getProviderSummary({ ...liveProvider, status: "warning" }, zhT)).toEqual({
    headline: "需要处理",
    detail: "提供方已安装，但服务器无法完成验证。",
  });
});
