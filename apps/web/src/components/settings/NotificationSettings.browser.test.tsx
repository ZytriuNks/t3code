import { type ClientSettingsPatch } from "@t3tools/contracts/settings";
import { render, stubGlobal } from "../../../test/render";
import { startAppLanguage } from "../../../test/appLocale";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

const notificationSettings = vi.hoisted(() => ({
  current: { notificationMode: "off" },
  update: vi.fn<(patch: ClientSettingsPatch) => Promise<void>>(),
}));

vi.mock("./useScopedSettings", () => ({
  useScopedSettings: <T,>(
    selector?: (settings: { notificationMode: string }) => T,
  ): T | { notificationMode: string } =>
    selector ? selector(notificationSettings.current) : notificationSettings.current,
  useUpdateScopedSettings: () => notificationSettings.update,
}));
vi.mock("./settingsSearch", () => ({
  useSearchableSetting: () => (id: string) => ({ id, title: id }),
}));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({
    title,
    description,
    control,
  }: {
    readonly title?: React.ReactNode;
    readonly description?: React.ReactNode;
    readonly control?: React.ReactNode;
  }) => (
    <div data-slot="settings-row">
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {control}
    </div>
  ),
}));
import { I18nProvider } from "../../i18n/I18nProvider";
import { NotificationSettings } from "./NotificationSettings";

async function setup() {
  await startAppLanguage("zh-CN");
  notificationSettings.current = { notificationMode: "off" };
  notificationSettings.update.mockReset().mockResolvedValue(undefined);
}
function view() {
  return (
    <I18nProvider>
      <NotificationSettings />
    </I18nProvider>
  );
}

describe("notification settings", () => {
  it("shows the notification modes and row copy in Simplified Chinese", async () => {
    await setup();
    await using screen = await render(view(), { locale: false });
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
    await setup();
    using _insecure = stubGlobal("isSecureContext", false);
    await using screen = await render(view(), { locale: false });
    await screen.getByRole("combobox").click();
    await page.getByRole("option", { name: "仅通知", exact: true }).click();
    await expect
      .element(
        screen.getByText(
          "通知功能需要通过 HTTPS 访问的受支持浏览器，或使用桌面应用。仍可选择“仅声音”。",
        ),
      )
      .toBeVisible();
    expect(notificationSettings.update).not.toHaveBeenCalled();
  });
  it("unlocks sound and saves the granted notification mode", async () => {
    await setup();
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
    await using screen = await render(view(), { locale: false });
    await screen.getByRole("combobox").click();
    await page.getByRole("option", { name: "通知与声音", exact: true }).click();
    await vi.waitFor(() =>
      expect(notificationSettings.update).toHaveBeenCalledExactlyOnceWith({
        notificationMode: "notifications-and-sound",
      }),
    );
    expect(resume).toHaveBeenCalledOnce();
  });
});
