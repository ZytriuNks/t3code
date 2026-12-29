import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import { ENVIRONMENT_ID } from "../../../test/serverConfig";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import * as Effect from "effect/Effect";
import { deviceEnvironment } from "../../state/device";
import { type DeviceServiceState } from "@t3tools/contracts/device";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { I18nProvider } from "../../i18n/I18nProvider";
import { Dialog } from "../ui/dialog";
import { WizardPopup } from "../ui/wizard";
import { DeviceSetup } from "./DeviceSetup";

const state = {
  hosts: [],
  hostStatus: "ready",
  hostStatuses: {},
  devices: [],
  sessions: [],
  onboardingCompleted: false,
  agentAccessEnabled: false,
  hubBasePath: "/api/device",
  revision: 1,
} satisfies DeviceServiceState;

async function setup(language = "zh-CN") {
  await startAppLanguage(language);
  await using stack = new AsyncDisposableStack();
  // 小屏布局会隐藏步骤文案，这些用例验证桌面向导中可见的翻译。
  const { innerWidth, innerHeight } = window;
  stack.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1280, 800);
  const { registry } = stack.use(settingsEnvironment());
  stack.use(vi.spyOn(deviceEnvironment.list, "run").mockReturnValue(Effect.succeed(state)));
  const screen = stack.use(
    await render(
      <RegistryContext value={registry}>
        <I18nProvider>
          <Dialog open modal={false}>
            <WizardPopup>
              <DeviceSetup environmentId={ENVIRONMENT_ID} state={state} />
            </WizardPopup>
          </Dialog>
        </I18nProvider>
      </RegistryContext>,
      { locale: false },
    ),
  );
  const owned = stack.move();
  return { ...screen, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}
describe("device setup localization", () => {
  it("renders the setup wizard copy and advances in Simplified Chinese", async () => {
    await using _screen = await setup();
    await expect.element(page.getByRole("heading", { name: "设置设备" })).toBeVisible();
    await expect
      .element(page.getByText("使用模拟器和仿真器前，先查看此环境中运行的内容。", { exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("设备中心", { exact: true })).toBeVisible();
    await expect.element(page.getByText("启用设备中心", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "取消" })).toBeVisible();
    await page.getByRole("button", { name: "继续", exact: true }).click();
    await expect.element(page.getByText("检查模拟器支持", { exact: true })).toBeVisible();
  });
  it("follows a language change without remounting the wizard", async () => {
    await using _screen = await setup();
    const dialog = page.getByRole("dialog").element();
    await switchAppLanguage("en");
    expect(page.getByRole("dialog").element()).toBe(dialog);
    await expect.element(page.getByRole("heading", { name: "Set up devices" })).toBeVisible();
    await expect.element(page.getByText("Device hub", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Enable the device hub", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Continue" })).toBeVisible();
  });
  it("renders the setup copy from the GT catalog in German", async () => {
    await using _screen = await setup("de");
    await expect.element(page.getByRole("heading", { name: "Geräte einrichten" })).toBeVisible();
    await expect.element(page.getByText("Simulatoren", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Geräte-Hub aktivieren", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Abbrechen", exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("Geräte-Hub", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Agentenzugriff", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect.element(page.getByText("Simulator-Unterstützung prüfen")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Erneut prüfen" })).toBeVisible();
    await page.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect.element(page.getByRole("button", { name: "Fertig", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Zurück", exact: true }).click();
    await expect.element(page.getByText("Simulator-Unterstützung prüfen")).toBeVisible();
  });
  it("renders the setup copy from the GT catalog in Polish", async () => {
    await using _screen = await setup("pl");
    await expect
      .element(page.getByRole("heading", { name: "Skonfiguruj urządzenia" }))
      .toBeVisible();
    await expect.element(page.getByText("Symulatory", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Włącz centrum urządzeń", { exact: true })).toBeVisible();
  });
});
