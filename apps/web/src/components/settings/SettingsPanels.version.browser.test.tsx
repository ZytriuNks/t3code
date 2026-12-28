import { RegistryContext } from "@effect/atom-react";
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts/ipc";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { act, render, stubGlobal } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";

// 仅在加载平台检测模块时模拟桌面预加载，更新状态由每个用例自己的桥提供。
vi.hoisted(async () => {
  vi.stubGlobal("desktopBridge", {});
  try {
    await import("../../env");
  } finally {
    vi.unstubAllGlobals();
  }
});
import { APP_VERSION } from "../../branding";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { I18nProvider } from "../../i18n/I18nProvider";
import {
  AboutSettingsPanel,
  ChatSettingsPanel,
  DiffsSettingsPanel,
  GeneralSettingsPanel,
} from "./SettingsPanels";

const installedState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "0.1.0-fork-7",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

function setup(getUpdateState?: () => Promise<DesktopUpdateState>) {
  const registry = AtomRegistry.make();
  let listener: ((state: DesktopUpdateState) => void) | undefined;
  const bridge = getUpdateState
    ? ({
        getUpdateState,
        onUpdateState: (next: (state: DesktopUpdateState) => void) => {
          listener = next;
          return () => {
            listener = undefined;
          };
        },
      } satisfies Pick<DesktopBridge, "getUpdateState" | "onUpdateState">)
    : undefined;
  const global = stubGlobal("desktopBridge", bridge);
  return {
    view: (includeSettings = false) => (
      <RegistryContext value={registry}>
        <I18nProvider>
          <SettingsScopeProvider search={{}} onChange={() => {}}>
            {includeSettings && <GeneralSettingsPanel />}
            {includeSettings && <ChatSettingsPanel />}
            {includeSettings && <DiffsSettingsPanel />}
            <AboutSettingsPanel />
          </SettingsScopeProvider>
        </I18nProvider>
      </RegistryContext>
    ),
    emit: (state: DesktopUpdateState) => {
      expect(listener).toBeTypeOf("function");
      listener!(state);
    },
    [Symbol.dispose]() {
      registry.dispose();
      global[Symbol.dispose]();
    },
  };
}

describe("settings app version", () => {
  it("switches general setting titles to Chinese without remounting", async () => {
    using fixture = setup();
    await startAppLanguage("en");
    await using screen = await render(fixture.view(true), { locale: false });
    await expect.element(screen.getByRole("heading", { name: "Project grouping" })).toBeVisible();
    await expect
      .element(
        screen.getByRole("heading", {
          name: "Open subagents, pull requests, and changes panels proactively",
          exact: true,
        }),
      )
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    for (const name of [
      "跨环境仓库分组",
      "项目排序",
      "发送快捷键",
      "自动打开子智能体、PR 与更改面板",
      "开源许可",
    ]) {
      await expect.element(screen.getByRole("heading", { name, exact: true })).toBeVisible();
    }
    await expect
      .element(screen.getByRole("heading", { name: "Project grouping" }))
      .not.toBeInTheDocument();
  });
  it("shows the running desktop version instead of the web bundle or downloaded update", async () => {
    await startAppLanguage("en");
    using fixture = setup(async () => ({
      ...installedState,
      status: "downloaded",
      availableVersion: "0.1.0-fork-8",
      downloadedVersion: "0.1.0-fork-8",
    }));
    await using screen = await render(fixture.view(), { locale: false });
    await expect.element(screen.getByText("0.1.0-fork-7", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("0.1.0-fork-8", { exact: true })).not.toBeInTheDocument();
  });
  it("updates the visible version from desktop events without remounting", async () => {
    const getUpdateState = vi.fn(async () => ({
      ...installedState,
      currentVersion: "0.1.0-fork-6",
    }));
    using fixture = setup(getUpdateState);
    await using screen = await render(fixture.view(), { locale: false });
    await expect.element(screen.getByText("0.1.0-fork-6", { exact: true })).toBeVisible();
    await act(() => fixture.emit(installedState));
    await expect.element(screen.getByText("0.1.0-fork-7", { exact: true })).toBeVisible();
    expect(getUpdateState).toHaveBeenCalledOnce();
  });
  it("uses the web bundle version without a desktop bridge", async () => {
    using fixture = setup();
    await using screen = await render(fixture.view(), { locale: false });
    await expect.element(screen.getByText(APP_VERSION, { exact: true })).toBeVisible();
  });
  it("replaces the fallback after the initial desktop state arrives", async () => {
    let resolveInitial!: (state: DesktopUpdateState) => void;
    const initial = new Promise<DesktopUpdateState>((resolve) => {
      resolveInitial = resolve;
    });
    using fixture = setup(() => initial);
    await using screen = await render(fixture.view(), { locale: false });
    await expect.element(screen.getByText(APP_VERSION, { exact: true })).toBeVisible();
    await act(() => resolveInitial(installedState));
    await expect.element(screen.getByText("0.1.0-fork-7", { exact: true })).toBeVisible();
  });
});
