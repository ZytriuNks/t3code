import type { ReactNode } from "react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => [],
}));
vi.mock("../../state/server", async (original) => ({
  ...(await original<typeof import("../../state/server")>()),
  EMPTY_SERVER_PROVIDERS: [],
  serverEnvironment: {
    providersValueAtom: () => Symbol("providers"),
    providerAuthState: () => Symbol("auth-state"),
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: undefined, error: null }),
}));
vi.mock("./ProviderAuthenticationSection", () => ({ ProviderAuthenticationSection: () => null }));
import { Dialog } from "../ui/dialog";
import { WizardPopup } from "../ui/wizard";

vi.mock("./settingsLayout", () => ({
  SettingsRow: ({
    title,
    description,
    control,
  }: {
    title: ReactNode;
    description: ReactNode;
    control: ReactNode;
  }) => (
    <section>
      <h2>{title}</h2>
      <div>{description}</div>
      {control}
    </section>
  ),
}));

import { I18nProvider } from "../../i18n/I18nProvider";
import { ProviderWizardAuthenticationStep } from "./ProviderWizardAuthenticationStep";

describe("provider wizard sign-in step language switching", () => {
  it("translates the discovery row and the footer action", async () => {
    await startAppLanguage("en");
    const ui = () => (
      <I18nProvider>
        <Dialog open>
          <WizardPopup>
            <ProviderWizardAuthenticationStep
              environmentId={EnvironmentId.make("environment")}
              environmentLabel="Laptop"
              instanceId={ProviderInstanceId.make("acpRegistry_kilo")}
              onFinish={() => undefined}
            />
          </WizardPopup>
        </Dialog>
      </I18nProvider>
    );
    await using _screen = await render(ui(), { locale: false });
    await expect.element(page.getByText("Skip for now", { exact: true })).toBeVisible();

    await switchAppLanguage("zh-CN");

    await expect.element(page.getByText("账户", { exact: true })).toBeVisible();
    await expect.element(page.getByText("正在查找登录方式…", { exact: true })).toBeVisible();
    await expect.element(page.getByText("暂时跳过", { exact: true })).toBeVisible();
  });
});
