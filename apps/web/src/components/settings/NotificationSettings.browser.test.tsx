import { RegistryContext } from "@effect/atom-react";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { readBrowserClientSettings } from "../../clientPersistenceStorage";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { render, stubGlobal } from "../../../test/render";
import { startAppLanguage } from "../../../test/appLocale";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { I18nProvider } from "../../i18n/I18nProvider";
import { NotificationSettings } from "./NotificationSettings";

async function setup() {
  await startAppLanguage("zh-CN");
  using stack = new DisposableStack();
  const { registry } = stack.use(settingsEnvironment());
  const original = getClientSettings();
  const key = "t3code:client-settings:v1";
  const stored = localStorage.getItem(key);
  const initial = { ...original, notificationMode: "off" as const };
  stack.defer(() => {
    __setClientSettingsForTests(original);
    if (stored === null) localStorage.removeItem(key);
    else localStorage.setItem(key, stored);
  });
  __setClientSettingsForTests(initial);
  const writes = stack.use(vi.spyOn(Storage.prototype, "setItem"));
  const owned = stack.move();
  return {
    view: (
      <RegistryContext value={registry}>
        <I18nProvider>
          <SettingsScopeProvider search={{}} onChange={() => {}}>
            <NotificationSettings />
          </SettingsScopeProvider>
        </I18nProvider>
      </RegistryContext>
    ),
    initial,
    saves: () => writes.mock.calls.filter(([name]) => name === key),
    [Symbol.dispose]: () => owned.dispose(),
  };
}

describe("notification settings", () => {
  it("shows the notification modes and row copy in Simplified Chinese", async () => {
    using fixture = await setup();
    await using screen = await render(fixture.view, { locale: false });
    const trigger = screen.getByRole("combobox");
    await expect.element(trigger).toHaveTextContent("关闭");
    await expect
      .element(
        screen.getByText(
          "会话完成、失败或需要输入或批准时发送系统提醒。仅在此设备上打开 T3 Code 时生效。",
        ),
      )
      .toBeVisible();
    await trigger.click();
    for (const label of ["关闭", "仅通知", "仅声音", "通知与声音"]) {
      await expect.element(page.getByRole("option", { name: label, exact: true })).toBeVisible();
    }
  });
  it("explains unsupported browser notifications without saving the selection", async () => {
    using fixture = await setup();
    using _insecure = stubGlobal("isSecureContext", false);
    await using screen = await render(fixture.view, { locale: false });
    await screen.getByRole("combobox").click();
    await page.getByRole("option", { name: "仅通知", exact: true }).click();
    await expect
      .element(
        screen.getByText(
          "通知功能需要通过 HTTPS 访问的受支持浏览器，或使用桌面应用。仍可选择“仅声音”。",
        ),
      )
      .toBeVisible();
    expect(getClientSettings()).toEqual(fixture.initial);
    expect(fixture.saves()).toHaveLength(0);
  });
  it("unlocks sound and saves the granted notification mode", async () => {
    using fixture = await setup();
    const resume = vi.fn().mockResolvedValue(undefined);
    using _secure = stubGlobal("isSecureContext", true);
    using _notification = stubGlobal("Notification", {
      requestPermission: vi.fn().mockResolvedValue("granted"),
    });
    using _audio = stubGlobal(
      "AudioContext",
      class {
        readonly state = "running";
        readonly resume = resume;
      },
    );
    await using screen = await render(fixture.view, { locale: false });
    await screen.getByRole("combobox").click();
    await page.getByRole("option", { name: "通知与声音", exact: true }).click();
    await vi.waitFor(() =>
      expect(readBrowserClientSettings()?.notificationMode).toBe("notifications-and-sound"),
    );
    expect(fixture.saves()).toHaveLength(1);
    expect(getClientSettings()).toEqual({
      ...fixture.initial,
      notificationMode: "notifications-and-sound",
    });
    expect(resume).toHaveBeenCalledOnce();
  });
});
