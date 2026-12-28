import { RegistryProvider } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { I18nProvider } from "../../i18n/I18nProvider";
import { serverEnvironment } from "../../state/server";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";

const environmentId = EnvironmentId.make("environment");
const instanceId = ProviderInstanceId.make("acpRegistry_kilo");
const provider: ServerProvider = {
  instanceId,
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
    const pending = Atom.initialValue(
      serverEnvironment.providerAuthState({ environmentId, input: { instanceId } }),
      AsyncResult.initial(true),
      { skipInitialRun: true },
    );
    const ui = (value: ServerProvider) => (
      <RegistryProvider initialValues={[pending]}>
        <I18nProvider>
          <ProviderAuthenticationSection
            environmentId={environmentId}
            environmentLabel="Laptop"
            instanceId={instanceId}
            provider={value}
            readOnly={false}
          />
        </I18nProvider>
      </RegistryProvider>
    );
    await using screen = await render(ui(provider), { locale: false });
    // 可直接使用的 ACP 实例不展示不必要的登录提示；只有需要登录时才显示发现状态。
    await expect.element(screen.getByRole("heading", { name: "Account" })).not.toBeInTheDocument();
    await screen.rerender(ui({ ...provider, auth: { status: "unauthenticated" } }));
    await expect
      .element(screen.getByText("Checking how to sign in…", { exact: true }))
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByText("正在查找登录方式…", { exact: true })).toBeVisible();
  });
});
