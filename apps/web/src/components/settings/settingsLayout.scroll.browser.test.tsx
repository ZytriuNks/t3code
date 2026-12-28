import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentPresentation } from "@t3tools/client-runtime/connection";
import { AuthSettingsWriteScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { getClientSettings } from "../../hooks/useSettings";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { environmentCatalog } from "../../connection/catalog";
import { environmentProjects } from "../../state/projects";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsRowCopyProvider,
  type SettingsRowCopy,
} from "./settingsLayout";
import "~/index.css";

async function setup() {
  await using stack = new AsyncDisposableStack();
  const container = document.createElement("div");
  container.style.cssText = "display:flex;flex-direction:column;height:300px;width:700px";
  const screen = stack.use(
    await render(
      <SettingsPageContainer>
        <div style={{ height: 1200, flexShrink: 0 }}>Long settings page</div>
      </SettingsPageContainer>,
      { container },
    ),
  );
  const viewport = container.querySelector<HTMLElement>("[data-settings-page-scroll]")!;
  await vi.waitFor(() => expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight));
  const owned = stack.move();
  return { ...screen, viewport, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

it("steps the actual settings viewport down and back up", async () => {
  await using screen = await setup();
  await screen.getByRole("button", { name: "Scroll down", exact: true }).click();
  await vi.waitFor(() => expect(screen.viewport.scrollTop).toBeGreaterThan(0));
  await expect
    .element(screen.getByRole("button", { name: "Scroll up", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Scroll up", exact: true }).click();
  await vi.waitFor(() => expect(screen.viewport.scrollTop).toBe(0));
});

it("lets the scrollbar reach both ends of the settings page", async () => {
  await using screen = await setup();
  const lane = screen.container.querySelector<HTMLElement>(
    '[role="scrollbar"][aria-orientation="vertical"]',
  )!;
  await act(() => lane.focus());
  await userEvent.keyboard("{End}");
  await vi.waitFor(() =>
    expect(
      screen.viewport.scrollHeight - screen.viewport.clientHeight - screen.viewport.scrollTop,
    ).toBeLessThanOrEqual(1),
  );
  await expect
    .element(page.elementLocator(lane))
    .toHaveAttribute("aria-valuenow", String(screen.viewport.scrollTop));
  await userEvent.keyboard("{Home}");
  await vi.waitFor(() => expect(screen.viewport.scrollTop).toBe(0));
});

const ZH_COPY: SettingsRowCopy = {
  resetToInheritedTooltip: "重置为继承值",
  resetToDefaultTooltip: "重置为默认值",
  resetToInheritedLabel: (label) => `将${label}重置为继承值`,
  resetToDefaultLabel: (label) => `将${label}重置为默认值`,
  overrideFallbackLabel: "覆盖项",
  reconnectSelectedEnvironment: "请重新连接所选环境后再更改此设置。",
  selectEnvironment: "环境级设置。请选择环境后再更改。",
  mixedAcrossEnvironments: "所选环境之间不一致",
  overriddenForProject: "已为此项目覆盖",
  inheritedFrom: (source) => `继承自 ${source}`,
  setOnEnvironment: "已在环境上设置",
  builtInDefault: "内置默认值",
  layerProject: "项目",
  layerEnvironment: "环境",
  layerDefault: "默认",
  inherits: "继承",
  on: "开",
  off: "关",
  dayCount: (count) => `${count} 天`,
  lastSelected: "上次选择",
  never: "从不",
  automatic: "自动",
  textGenerationModel: "文本生成模型",
  sourceControlWriterModel: "源代码管理写作模型",
  notSet: "未设置",
  empty: "空",
  itemCount: (count) => `${count} 项`,
  custom: "自定义",
  envModeLocal: "当前检出",
  envModeWorktree: "新工作树",
  overriddenBy: "被以下项目覆盖",
  resetOverride: (count) => (count === 1 ? "重置" : "全部重置"),
  projectOverrideSummary: (summary, count) => `${summary} · ${count} 个项目覆盖`,
  showSourceLabel: (summary) => `${summary}。查看此值的来源`,
};

async function renderRow(title: ReactNode, mixed = false) {
  const environmentId = EnvironmentId.make("laptop");
  const projectId = ProjectId.make("project");
  const projects = [
    {
      environmentId,
      id: projectId,
      title: "Project",
      workspaceRoot: "/work/project",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      scripts: [],
    },
  ];
  const environment = {
    entry: {
      target: {
        _tag: "PrimaryConnectionTarget",
        environmentId,
        label: "Laptop",
        httpBaseUrl: window.location.origin,
      },
    },
    connection: { phase: "connected" },
    serverConfig: {
      environment: { platform: { machine: "server" } },
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } },
      },
    },
  } as unknown as EnvironmentPresentation;
  const project = buildSidebarProjectSnapshots({
    projects,
    settings: getClientSettings(),
    primaryEnvironmentId: null,
    resolveEnvironmentLabel: () => "Laptop",
  })[0]!.projectKey;
  await using stack = new AsyncDisposableStack();
  const registry = stack.adopt(
    AtomRegistry.make({
      initialValues: [
        Atom.initialValue(
          environmentCatalog.catalogAtom,
          AsyncResult.success({ isReady: true, entries: new Map() }),
          { skipInitialRun: true },
        ),
        Atom.initialValue(environmentProjects.projectsAtom, projects, { skipInitialRun: true }),
        Atom.initialValue(
          environmentPresentations.presentationsAtom,
          new Map([[environmentId, environment]]),
          { skipInitialRun: true },
        ),
        Atom.initialValue(
          environmentSession.sessionStateAtom(environmentId),
          AsyncResult.success<AuthSessionState>({
            authenticated: true,
            scopes: [AuthSettingsWriteScope],
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: ["one-time-token"],
              sessionMethods: ["bearer-access-token"],
              sessionCookieName: "t3_session",
            },
          }),
          { skipInitialRun: true },
        ),
      ],
    }),
    (registry) => registry.dispose(),
  );
  const screen = stack.use(
    await render(
      <RegistryContext value={registry}>
        <SettingsScopeProvider
          search={mixed ? { machine: environmentId } : { project }}
          onChange={() => {}}
        >
          <SettingsRowCopyProvider copy={ZH_COPY}>
            <SettingsRow
              serverScoped
              settingKeys={["defaultAutoPull"]}
              title={title}
              mixed={mixed}
            />
          </SettingsRowCopyProvider>
        </SettingsScopeProvider>
      </RegistryContext>,
    ),
  );
  const owned = stack.move();
  return { ...screen, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

describe("settings row copy", () => {
  it("keeps the reset affordance in English when no copy provider is mounted", async () => {
    await using screen = await render(
      <SettingResetButton label="default automatic pull" onClick={() => undefined} />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Reset default automatic pull to default" }))
      .toBeVisible();
  });
  it("labels the reset affordance and its tooltip from the mounted copy", async () => {
    await using screen = await render(
      <SettingsRowCopyProvider copy={ZH_COPY}>
        <SettingResetButton label="default automatic pull" onClick={() => undefined} />
      </SettingsRowCopyProvider>,
    );
    await screen.getByRole("button", { name: "将default automatic pull重置为默认值" }).hover();
    await expect.element(page.getByText("重置为默认值", { exact: true })).toBeVisible();
  });
  it("keeps an explicitly passed tooltip ahead of the mounted copy", async () => {
    await using screen = await render(
      <SettingsRowCopyProvider copy={ZH_COPY}>
        <SettingResetButton
          label="default automatic pull"
          tooltip="Reset automatic pull to off"
          onClick={() => undefined}
        />
      </SettingsRowCopyProvider>,
    );
    await screen.getByRole("button", { name: "将default automatic pull重置为默认值" }).hover();
    await expect
      .element(page.getByText("Reset automatic pull to off", { exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("重置为默认值", { exact: true })).not.toBeInTheDocument();
  });
  it("summarizes a mixed selection with the mounted copy", async () => {
    await using screen = await renderRow("Automatically pull", true);
    await expect.element(screen.getByRole("button", { name: /所选环境之间不一致/ })).toBeVisible();
  });
  it("summarizes a project override with the mounted copy", async () => {
    await using screen = await renderRow("Automatically pull");
    await expect.element(screen.getByRole("button", { name: /已为此项目覆盖/ })).toBeVisible();
    const reset = screen.getByRole("button", { name: "将Automatically pull重置为继承值" });
    await expect.element(reset).toBeVisible();
    await reset.hover();
    await expect.element(page.getByText("重置为继承值", { exact: true })).toBeVisible();
  });
  it("names the overridden row from the mounted copy when its title is a node", async () => {
    await using screen = await renderRow(<span>Automatically pull</span>);
    await expect
      .element(screen.getByRole("button", { name: "将覆盖项重置为继承值" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "将override重置为继承值" }))
      .not.toBeInTheDocument();
  });
});
