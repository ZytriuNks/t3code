import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { ENVIRONMENT_ID as environmentId, makeServerConfig } from "../../../test/serverConfig";
import { RegistryContext } from "@effect/atom-react";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type ClientSettings,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { T3_PROJECT_FILE_NAME } from "@t3tools/contracts/t3ProjectFile";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render } from "../../../test/render";
import { readBrowserClientSettings } from "../../clientPersistenceStorage";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { I18nProvider } from "../../i18n/I18nProvider";
import { whenLocaleReady } from "../../i18n/runtime";
import { ensureLocalApi } from "../../localApi";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { getProjectFileQueryAtom } from "../files/projectFilesQueryState";
import { pendingScopedWritesAtom } from "./scopedSettings";
import { SettingsScopeProvider, useSettingsScope } from "./SettingsScopeContext";
import { SETTINGS_DEVICE_ONLY_PATHS } from "./SettingsScopeSentence";
import { useSettingsRestore } from "./SettingsPanels";

const projectId = ProjectId.make("restore-project");
const project = {
  id: projectId,
  environmentId,
  title: "Restore project",
  workspaceRoot: "/restore-project",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-09-07T00:00:00.000Z",
  updatedAt: "2026-09-07T00:00:00.000Z",
};

function RestoreControls() {
  const { scope } = useSettingsScope();
  const { changedSettingLabels, restoreDefaults } = useSettingsRestore();
  return (
    <>
      <output data-scope={scope.kind}>{changedSettingLabels.join(", ")}</output>
      <button type="button" onClick={() => void restoreDefaults()}>
        Reset
      </button>
    </>
  );
}

async function setup(
  options: {
    client?: Partial<ClientSettings>;
    server?: Partial<ServerSettings>;
    scope?: "project" | "checkout";
  } = {},
) {
  await using stack = new AsyncDisposableStack();
  stack.use(vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]));
  await startAppLanguage("system");
  const previous = getClientSettings();
  const storageKey = "t3code:client-settings:v1";
  const stored = localStorage.getItem(storageKey);
  stack.defer(async () => {
    __setClientSettingsForTests(previous);
    await whenLocaleReady();
    if (stored === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, stored);
  });
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, ...options.client });
  await whenLocaleReady();
  const group = buildSidebarProjectSnapshots({
    projects: [project],
    settings: getClientSettings(),
    primaryEnvironmentId: environmentId,
    resolveEnvironmentLabel: () => "Laptop",
  })[0]!;
  const search = options.scope
    ? {
        project: group.projectKey,
        ...(options.scope === "checkout"
          ? { checkout: group.memberProjects[0]!.physicalProjectKey }
          : {}),
      }
    : {};
  const config = makeServerConfig([], false, { ...options.server });
  const { registry } = stack.use(
    settingsEnvironment({
      serverConfig: {
        ...config,
        environment: {
          ...config.environment,
          capabilities: { ...config.environment.capabilities, projectSettingsOverrides: true },
        },
      },
      initialValues: options.scope
        ? [
            Atom.initialValue(
              getProjectFileQueryAtom(environmentId, project.workspaceRoot, T3_PROJECT_FILE_NAME),
              AsyncResult.success({
                relativePath: T3_PROJECT_FILE_NAME,
                contents: "",
                truncated: false,
                exists: false,
                byteLength: 0,
              }),
              { skipInitialRun: true },
            ),
          ]
        : [],
    }),
  );
  if (options.scope)
    registry.ensureNode(environmentProjects.projectsAtom).setInitialValue([project]);
  // 保存前应用会重新读取实时授权；只拦截外发的设置命令。
  const session = Atom.make(registry.get(environmentSession.sessionStateAtom(environmentId)));
  stack.use(vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session));
  let saved = config.settings;
  const save = stack.use(
    vi.spyOn(serverEnvironment.updateSettings, "run").mockImplementation((_registry, request) =>
      Effect.sync(() => {
        saved = applyServerSettingsPatch(saved, request.input.patch);
        return saved;
      }),
    ),
  );
  const api = ensureLocalApi();
  const confirm = stack.use(vi.spyOn(api.dialogs, "confirm"));
  const persist = stack.use(vi.spyOn(api.persistence, "setClientSettings"));
  const screen = stack.use(
    await render(
      <RegistryContext value={registry}>
        <I18nProvider>
          <SettingsScopeProvider
            search={search}
            onChange={() => {}}
            deviceOnly={SETTINGS_DEVICE_ONLY_PATHS.has("/settings/general")}
          >
            <RestoreControls />
          </SettingsScopeProvider>
        </I18nProvider>
      </RegistryContext>,
      { locale: false },
    ),
  );
  const summary = screen.getByRole("status");
  await expect.element(summary).toHaveAttribute("data-scope", options.scope ?? "all");
  const reset = async (accepted = true) => {
    confirm.mockResolvedValueOnce(accepted);
    await screen.getByRole("button", { name: "Reset" }).click();
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.any(String), { variant: "destructive" });
    if (accepted) {
      await vi.waitFor(() => {
        expect(save).toHaveBeenCalledOnce();
        expect(persist).toHaveBeenCalledOnce();
        expect(appAtomRegistry.get(pendingScopedWritesAtom)).toHaveLength(0);
      });
      expect(save.mock.calls[0]![1].environmentId).toBe(environmentId);
      await whenLocaleReady();
    }
    return confirm.mock.calls[0]![0];
  };
  const owned = stack.move();
  return {
    summary,
    reset,
    save,
    persist,
    saved: () => saved,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

describe("restoring V2 settings", () => {
  it.each([
    ["autoResumeLimitedThreads", true, "Resume after usage limits"],
    ["snoozeLimitedThreads", true, "Snooze until limits reset"],
    ["scratchBaseDirectory", "D:/isolated/scratch", "No-project chats base directory"],
  ] as const)(
    "restores %s when it is the only changed server setting",
    async (key, value, label) => {
      await using fixture = await setup({ server: { [key]: value } });
      expect(fixture.summary.element().textContent).toBe(label);
      expect(await fixture.reset()).toContain(label);
      expect(fixture.saved()[key]).toBe(DEFAULT_SERVER_SETTINGS[key]);
    },
  );

  it.each([
    ["persistComposerContextStrip", true, "Composer context"],
    ["language", "en", "Language"],
    ["autoExpandThreadDetailsPanel", false, "Automatically expand workspace details"],
    ["hideUnavailableContextMenuItems", true, "Hide unavailable context menu items"],
    ["legacySidebarEnabled", true, "Sidebar style"],
    ["legacySidebarProjectGuides", false, "Indentation guides"],
    ["legacySidebarThreadStatusDots", true, "Thread status dots"],
    ["legacySidebarHideStatusLabels", true, "Hide thread status labels"],
  ] as const)("restores the device setting %s after confirmation", async (key, value, label) => {
    await using fixture = await setup({ client: { [key]: value } });
    expect(fixture.summary.element().textContent).toBe(label);
    expect(await fixture.reset()).toContain(label);
    expect(getClientSettings()[key]).toBe(DEFAULT_CLIENT_SETTINGS[key]);
    expect(readBrowserClientSettings()?.[key]).toBe(DEFAULT_CLIENT_SETTINGS[key]);
  });

  it("refreshes the reset summary and confirmation when the app language changes", async () => {
    await using fixture = await setup({ client: { language: "en" } });
    const summary = fixture.summary.element();
    expect(summary.textContent).toBe("Language");
    await switchAppLanguage("zh-CN");
    await expect.element(fixture.summary).toHaveTextContent("语言");
    expect(fixture.summary.element()).toBe(summary);
    expect(summary.textContent).toBe("语言");
    const message = await fixture.reset();
    expect(message).toContain("恢复默认设置？");
    expect(message).toContain("将重置：语言。");
    expect(readBrowserClientSettings()?.language).toBe(DEFAULT_CLIENT_SETTINGS.language);
  });

  it.each(["project", "checkout"] as const)(
    "restores local and project settings through the real planner at %s scope",
    async (scope) => {
      await using fixture = await setup({
        scope,
        client: { language: "zh-CN" },
        server: {
          scratchBaseDirectory: "D:/environment-only",
          projectSettingsOverrides: {
            [projectId]: {
              conversationStructure: "restructured",
              smoothTextFadeDurationMs: 450,
              defaultAutoPull: true,
            },
          },
        },
      });
      const summary = fixture.summary.element().textContent;
      const message = await fixture.reset();
      const saved = fixture.saved();
      expect(resolveProjectSettings(saved, projectId).settings).toMatchObject({
        conversationStructure: DEFAULT_SERVER_SETTINGS.conversationStructure,
        smoothTextFadeDurationMs: DEFAULT_SERVER_SETTINGS.smoothTextFadeDurationMs,
        defaultAutoPull: true,
      });
      expect(readBrowserClientSettings()?.language).toBe(DEFAULT_CLIENT_SETTINGS.language);
      expect(saved.scratchBaseDirectory).toBe("D:/environment-only");
      for (const text of [summary, message]) {
        expect(text).toContain("语言");
        expect(text).not.toMatch(/No-project chats base directory|无项目对话主目录/);
      }
    },
  );

  it("does not reset settings after cancellation", async () => {
    await using fixture = await setup({ server: { autoResumeLimitedThreads: true } });
    expect(await fixture.reset(false)).toContain("Resume after usage limits");
    expect(fixture.save).not.toHaveBeenCalled();
    expect(fixture.persist).not.toHaveBeenCalled();
    expect(fixture.saved().autoResumeLimitedThreads).toBe(true);
  });
});
