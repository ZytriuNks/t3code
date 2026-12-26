import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type AcpRegistrySearchAgent } from "@t3tools/contracts/acpRegistry";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/useSettings")>()),
  useEnvironmentSettings: () => ({ providerInstances: {} }),
  usePersistEnvironmentProviderInstanceMutation: () => vi.fn(),
}));
vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock("../../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/server")>();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      searchAcpRegistry: () => Symbol("search"),
    },
  };
});
vi.mock("../../state/query", async (original) => ({
  ...(await original<typeof import("../../state/query")>()),
  useEnvironmentQuery: () => ({
    data: { agents: [] as AcpRegistrySearchAgent[] },
    error: null,
    isPending: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));

vi.mock("./CodexSetupSection", () => ({ AddManagedCodexAccountDialog: () => null }));

import { I18nProvider } from "../../i18n/I18nProvider";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";

describe("add provider dialog language switching", () => {
  it("translates the wizard and its ACP Registry search step", async () => {
    await startAppLanguage("en");
    const dialog = () => (
      <I18nProvider>
        <AddProviderInstanceDialog
          open
          environmentId={EnvironmentId.make("environment")}
          environmentLabel="Laptop"
          onOpenChange={() => undefined}
        />
      </I18nProvider>
    );
    await using _screen = await render(dialog(), { locale: false });
    await expect
      .element(page.getByRole("heading", { name: "Add provider", exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("Configure manually", { exact: true })).toBeVisible();
    // The ACP Registry search lives behind "Show more", as it does for a user.
    await page.getByRole("button", { name: "Show more", exact: true }).click();
    await expect
      .element(page.getByText("No compatible agents found", { exact: true }))
      .toBeVisible();

    await switchAppLanguage("zh-CN");
    await expect
      .element(page.getByRole("heading", { name: "添加提供方", exact: true }))
      .toBeVisible();
    for (const text of [
      "在 Laptop 上添加账户或配置提供方。",
      "手动配置",
      "或从 ACP Registry 中选择",
      "选择智能体",
      "手动输入",
      "未找到兼容的智能体",
    ]) {
      await expect.element(page.getByText(text, { exact: true })).toBeVisible();
    }
    await expect
      .element(page.getByText("Configure manually", { exact: true }))
      .not.toBeInTheDocument();
  });
});
