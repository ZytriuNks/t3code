import { RegistryContext } from "@effect/atom-react";
import { BearerConnectionTarget } from "@t3tools/client-runtime/connection";
import type { DesktopPreviewBridge } from "@t3tools/contracts/ipc";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ENVIRONMENT_ID as environmentId, makeServerConfig } from "../../../test/serverConfig";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { type BrowserImportSource } from "@t3tools/contracts/browserImport";
import { type DeviceServiceState } from "@t3tools/contracts/device";
import { useMessages } from "gt-react";
import { StrictMode } from "react";
import "~/index.css";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render } from "../../../test/render";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

// 仅在平台检测和预览桥初始化时提供桌面预加载边界，不接触真实浏览器数据。
const preview = await vi.hoisted(async () => {
  const bridge = {
    listBrowserImportSources: vi.fn<DesktopPreviewBridge["listBrowserImportSources"]>(),
    clearCookies: vi.fn<DesktopPreviewBridge["clearCookies"]>(),
    clearCache: vi.fn<DesktopPreviewBridge["clearCache"]>(),
  };
  vi.stubGlobal("desktopBridge", { preview: bridge });
  try {
    await Promise.all([import("../../env"), import("../preview/previewBridge")]);
  } finally {
    vi.unstubAllGlobals();
  }
  return bridge;
});

import { DeviceHostAvailability } from "../device/DeviceHostAvailability";
import { deviceEnvironment } from "../../state/device";
import { toastManager } from "../ui/toast";
import { SettingsScopeProvider } from "./SettingsScopeContext";

import { I18nProvider } from "../../i18n/I18nProvider";
import { getClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { platformSetupStatus } from "../device/DeviceSetup";
import { BrowserSettingsPanel, DevicesSettingsPanel } from "./IntegrationsSettings";

const chrome: BrowserImportSource = {
  id: "chrome",
  name: "Chrome",
  profiles: [{ directory: "Default", name: "Default" }],
};
function setup() {
  preview.listBrowserImportSources.mockReset().mockResolvedValue([chrome]);
  preview.clearCookies.mockReset().mockResolvedValue(undefined);
  preview.clearCache.mockReset().mockResolvedValue(undefined);
}

async function openPanel(language: "en" | "zh-CN") {
  await startAppLanguage(language);
  await using stack = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  stack.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1280, 900);
  const previous = getClientSettings();
  stack.defer(() =>
    updateClientSettings({
      browserProfiles: previous.browserProfiles,
      browserDefaultViewport: previous.browserDefaultViewport,
    }),
  );
  await updateClientSettings({
    browserProfiles: [{ id: "profile-work", name: "Work", kind: "persistent" }],
    browserDefaultViewport: { _tag: "freeform", width: 390, height: 844 },
  });
  // 远程环境可配置设备，但不是本机 Cookie 的导入目标。
  const { registry } = stack.use(
    settingsEnvironment({
      target: new BearerConnectionTarget({ environmentId, connectionId: "mac", label: "Mac" }),
      offline: true,
      serverConfig: makeServerConfig([], false, { enableDeviceSupport: true }),
      initialValues: [
        Atom.initialValue(
          deviceEnvironment.state({ environmentId, input: {} }),
          AsyncResult.success(deviceState({ hosts: [], onboardingCompleted: true })),
          { skipInitialRun: true },
        ),
      ],
    }),
  );
  const screen = stack.use(
    await render(
      <StrictMode>
        <RegistryContext value={registry}>
          <I18nProvider>
            <SettingsScopeProvider search={{}} onChange={() => {}}>
              <BrowserSettingsPanel />
              <DevicesSettingsPanel />
            </SettingsScopeProvider>
          </I18nProvider>
        </RegistryContext>
      </StrictMode>,
      { locale: false },
    ),
  );
  const owned = stack.move();
  return { ...screen, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

describe("Integrations settings localization", () => {
  it("renders browser sections in Chinese and places devices after the browser", async () => {
    setup();
    await using screen = await openPanel("zh-CN");
    await screen.getByRole("button", { name: "高级", exact: true }).click();
    for (const label of ["浏览", "浏览器配置", "默认浏览器视口", "设备"]) {
      await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
    }
    const sections = [...screen.container.querySelectorAll("section[id]")].map((node) => node.id);
    expect(sections.indexOf("devices")).toBeGreaterThan(sections.indexOf("browser"));
  });
  it("does not scan browser files when entering or revisiting settings", async () => {
    setup();
    await using screen = await openPanel("zh-CN");
    expect(preview.listBrowserImportSources).not.toHaveBeenCalled();
    await screen.unmount();
    await using _reopened = await openPanel("zh-CN");
    expect(preview.listBrowserImportSources).not.toHaveBeenCalled();
  });
  it("loads import sources only when opening the translated profiles menu", async () => {
    setup();
    let resolveSources!: (sources: BrowserImportSource[]) => void;
    preview.listBrowserImportSources.mockReturnValue(
      new Promise<BrowserImportSource[]>((resolve) => {
        resolveSources = resolve;
      }),
    );
    await using screen = await openPanel("zh-CN");
    await expect.element(screen.getByText("默认", { exact: true })).toBeVisible();
    await expect.element(screen.getByRole("textbox", { name: "重命名 Work" })).toBeVisible();
    await screen.getByRole("button", { name: "添加浏览器配置" }).click();
    await expect.element(page.getByText("空白浏览器配置", { exact: true })).toBeVisible();
    await expect.element(page.getByText("导入来源", { exact: true })).toBeVisible();
    await expect.element(page.getByText("正在查找浏览器…", { exact: true })).toBeVisible();
    expect(preview.listBrowserImportSources).toHaveBeenCalledOnce();
    resolveSources([chrome]);
    await expect.element(page.getByRole("menuitem", { name: "Chrome" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Chrome" })).toBeDisabled();
    await expect
      .element(page.getByText("连接一个环境以导入 Cookie", { exact: true }))
      .toBeVisible();
  });
  it("localizes the browser and device controls", async () => {
    setup();
    await using screen = await openPanel("zh-CN");
    await screen.getByRole("button", { name: "高级", exact: true }).click();
    await screen.getByRole("combobox", { name: "默认浏览器视口", exact: true }).click();
    await expect.element(page.getByText("标准", { exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await screen.getByRole("combobox", { name: "默认浏览器外观", exact: true }).click();
    await expect.element(page.getByRole("option", { name: "浅色", exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(screen.getByRole("combobox", { name: "链接打开方式" }))
      .toHaveTextContent("你的默认浏览器");
    await expect.element(screen.getByLabelText("设备中心", { exact: true })).toBeChecked();
    await expect
      .element(screen.getByLabelText("智能体设备访问", { exact: true }))
      .not.toBeChecked();
    for (const label of [
      "旋转为横向",
      "链接打开方式",
      "自动显示浮动预览",
      "设备中心",
      "智能体设备访问",
    ]) {
      await expect.element(screen.getByLabelText(label, { exact: true })).toBeVisible();
    }
  });
  it("clears a built-in profile and reports a saved profile removal failure", async () => {
    setup();
    await using screen = await openPanel("zh-CN");
    using toast = vi.spyOn(toastManager, "add").mockReturnValue("clear");
    await screen.getByRole("button", { name: "Default 的选项" }).click();
    await expect
      .element(page.getByRole("menuitem", { name: "移除浏览器配置和数据" }))
      .not.toBeInTheDocument();
    await page.getByRole("menuitem", { name: "清除 Cookie 和缓存" }).click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        type: "success",
        title: "已清除 Default 的 Cookie 和缓存",
      }),
    );
    await screen.getByRole("button", { name: "Work 的选项" }).click();
    await expect.element(page.getByRole("menuitem", { name: "设为默认" })).toBeVisible();
    await page.getByRole("menuitem", { name: "移除浏览器配置和数据" }).click();
    await expect
      .element(page.getByRole("heading", { name: "移除“Work”？", exact: true }))
      .toBeVisible();
    expect(page.getByRole("alertdialog").element().textContent).toContain(
      "服务器上的浏览器标签页会立即关闭。",
    );
    for (const clear of [preview.clearCookies, preview.clearCache]) {
      expect(clear).toHaveBeenCalledTimes(2);
      expect(clear).toHaveBeenCalledWith(environmentId, "default");
      expect(clear).toHaveBeenCalledWith("offline-env", "default");
    }
    preview.clearCookies.mockRejectedValueOnce(new Error("locked"));
    await page.getByRole("button", { name: "移除浏览器配置", exact: true }).click();
    await expect
      .element(screen.getByText("无法删除浏览器配置数据，请重试。", { exact: true }))
      .toBeVisible();
    expect(getClientSettings().browserProfiles.map((profile) => profile.id)).toEqual([
      "profile-work",
    ]);
  });
  it("follows a switch from English to Chinese without remounting", async () => {
    setup();
    await using screen = await openPanel("en");
    await expect.element(screen.getByRole("button", { name: "Add profile" })).toBeVisible();
    await expect.element(screen.getByRole("textbox", { name: "Rename Work" })).toBeVisible();
    await screen.getByRole("button", { name: "Work options" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Set as default" })).toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(page.getByRole("menuitem", { name: "设为默认" })).toBeVisible();
    await expect
      .element(page.getByRole("menuitem", { name: "Set as default" }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("button", { name: "添加浏览器配置" })).toBeVisible();
    await expect.element(screen.getByRole("textbox", { name: "重命名 Work" })).toBeVisible();
    await expect.element(screen.getByLabelText("设备中心", { exact: true })).toBeVisible();
  });
});

const deviceState = (overrides: Partial<DeviceServiceState> = {}): DeviceServiceState => ({
  hosts: [
    {
      id: "local",
      kind: "local",
      label: "This machine",
      hubInstalled: false,
      agentDeviceInstalled: false,
      platforms: [
        { platform: "ios", available: true },
        { platform: "android", available: true },
      ],
    },
  ],
  hostStatus: "ready",
  hostStatuses: {},
  devices: [],
  sessions: [],
  onboardingCompleted: false,
  agentAccessEnabled: false,
  hubBasePath: "/api/device-hub",
  revision: 0,
  ...overrides,
});

/** Resolves the guidance the device panel shows, in the provider's language. */
function PlatformGuidance({ platform }: { readonly platform: "ios" | "android" }) {
  const messages = useMessages();
  return <p>{platformSetupStatus(deviceState(), platform, messages).message}</p>;
}

describe("device setup guidance", () => {
  it("localizes the platform guidance through the GT catalog", async () => {
    await startAppLanguage("zh-CN");
    await using screen = await render(
      <I18nProvider>
        <PlatformGuidance platform="ios" />
        <DeviceHostAvailability
          platforms={[
            { platform: "ios", available: true },
            { platform: "android", available: false },
          ]}
        />
      </I18nProvider>,
      { locale: false },
    );
    await expect.element(screen.getByText(/已安装 Xcode，但没有可用的 iOS 模拟器。/)).toBeVisible();
    await expect.element(screen.getByText("Android 不可用", { exact: true })).toBeVisible();
    await switchAppLanguage("de");
    await expect.element(screen.getByText("iOS verfügbar", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("Android nicht verfügbar", { exact: true }))
      .toBeVisible();
  });

  it("directs users to install an iOS runtime and create an Android virtual device", () => {
    expect(platformSetupStatus(deviceState(), "ios").message).toContain("Xcode Settings");
    expect(platformSetupStatus(deviceState(), "android").message).toContain("Device Manager");
  });

  it("preserves a specific missing-tool explanation from the server", () => {
    const state = deviceState({
      hosts: [
        {
          ...deviceState().hosts[0]!,
          platforms: [
            { platform: "ios", available: true },
            { platform: "android", available: false, reason: "Android Emulator is missing." },
          ],
        },
      ],
    });
    expect(platformSetupStatus(state, "android").message).toBe("Android Emulator is missing.");
  });
});
