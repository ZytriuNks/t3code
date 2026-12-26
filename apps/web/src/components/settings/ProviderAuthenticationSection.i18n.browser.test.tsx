import type { ReactNode } from "react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: undefined, error: null }),
}));
vi.mock("../../state/server", async (original) => ({
  ...(await original<typeof import("../../state/server")>()),
  serverEnvironment: {
    providerAuthState: () => "auth-state",
    startProviderAuth: "start",
    respondProviderAuth: "respond",
    completeProviderAuth: "complete",
    cancelProviderAuth: "cancel",
    logoutProviderAuth: "logout",
  },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({ title, description }: { title: ReactNode; description: ReactNode }) => (
    <section>
      <h2>{title}</h2>
      <div>{description}</div>
    </section>
  ),
}));

import { I18nProvider } from "../../i18n/I18nProvider";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";

const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("acpRegistry"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "unknown" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

describe("provider authentication language switching", () => {
  it("updates the live sign-in discovery status when the app language changes", async () => {
    await startAppLanguage("en");
    const ui = () => (
      <I18nProvider>
        <ProviderAuthenticationSection
          environmentId={EnvironmentId.make("environment")}
          environmentLabel="Laptop"
          instanceId={provider.instanceId}
          provider={provider}
          readOnly={false}
        />
      </I18nProvider>
    );
    await using screen = await render(ui(), { locale: false });
    await expect
      .element(screen.getByText("Discovering sign-in methods…", { exact: true }))
      .toBeVisible();

    await switchAppLanguage("zh-CN");

    await expect.element(screen.getByText("正在查找登录方式…", { exact: true })).toBeVisible();
  });
});
