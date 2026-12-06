import type { ReactNode } from "react";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("../../state/sourceControl", async (original) => ({
  ...(await original<typeof import("../../state/sourceControl")>()),
  sourceControlEnvironment: {},
}));
vi.mock("./SettingsScopeContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./SettingsScopeContext")>()),
  useSettingsScope: () => ({
    scope: { kind: "all", environmentIds: [] },
    environment: null,
    connectedEnvironments: [],
  }),
}));
vi.mock("./ProjectDefaultsSettings", () => ({ ProjectDefaultsSettings: () => null }));
vi.mock("./SourceControlWritingSettings", () => ({
  SourceControlWritingSettingsSection: () => null,
}));
vi.mock("./settingsLayout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./settingsLayout")>()),
  SettingsPageContainer: ({ children }: { children: ReactNode }) => <>{children}</>,
  SettingsSection: ({ children, title }: { children: ReactNode; title: string }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
  PolicyTooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  SettingResetButton: () => null,
  SettingsSearchTarget: ({ children }: { children: ReactNode }) => <>{children}</>,
  useSettingsSearchTargetId: () => "source-control",
}));

import { SourceControlSettingsPanel } from "./SourceControlSettings";
import { I18nProvider } from "../../i18n/I18nProvider";

function panel() {
  return (
    <I18nProvider>
      <SourceControlSettingsPanel />
    </I18nProvider>
  );
}

describe("SourceControlSettings localization", () => {
  it("renders the server environment empty state in Simplified Chinese", async () => {
    await startAppLanguage("zh-CN");
    await using screen = await render(panel(), { locale: false });
    await expect.element(screen.getByText("服务器环境", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("连接一个环境以查看其版本控制工具和托管集成。"))
      .toBeVisible();
  });

  it("follows language changes without remounting the settings page", async () => {
    await startAppLanguage("zh-CN");
    await using screen = await render(panel(), { locale: false });
    await switchAppLanguage("en");
    await expect.element(screen.getByText("Server environment", { exact: true })).toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Connect an environment to inspect its version control tools and hosting integrations.",
        ),
      )
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByText("服务器环境", { exact: true })).toBeVisible();
  });
});
