import { RegistryProvider } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { I18nProvider } from "../../i18n/I18nProvider";
import { serverEnvironment } from "../../state/server";
import { Dialog } from "../ui/dialog";
import { WizardPopup } from "../ui/wizard";
import { ProviderWizardAuthenticationStep } from "./ProviderWizardAuthenticationStep";

describe("provider wizard sign-in step language switching", () => {
  it("translates the discovery row and the footer action", async () => {
    await startAppLanguage("en");
    const environmentId = EnvironmentId.make("environment");
    const instanceId = ProviderInstanceId.make("acpRegistry_kilo");
    const initialValues = [
      Atom.initialValue(serverEnvironment.providersValueAtom(environmentId), [], {
        skipInitialRun: true,
      }),
      Atom.initialValue(
        serverEnvironment.providerAuthState({ environmentId, input: { instanceId } }),
        AsyncResult.initial(true),
        { skipInitialRun: true },
      ),
    ];
    await using _screen = await render(
      <RegistryProvider initialValues={initialValues}>
        <I18nProvider>
          <Dialog open>
            <WizardPopup>
              <ProviderWizardAuthenticationStep
                environmentId={environmentId}
                environmentLabel="Laptop"
                instanceId={instanceId}
                onFinish={() => undefined}
              />
            </WizardPopup>
          </Dialog>
        </I18nProvider>
      </RegistryProvider>,
      { locale: false },
    );
    await expect.element(page.getByText("Checking how to sign in…", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Skip for now", exact: true }))
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(page.getByRole("heading", { name: "账户", exact: true })).toBeVisible();
    await expect.element(page.getByText("正在查找登录方式…", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "暂时跳过", exact: true })).toBeVisible();
  });
});
