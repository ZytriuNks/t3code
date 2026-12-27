import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    branchNaming: { onChange: (_patch: ServerSettingsPatch) => {} },
    updateSettings: vi.fn(),
    alert: vi.fn(),
    targets: [] as ReturnType<typeof environment>[],
    readOnly: new Set<string>(),
    projectSelected: false,
    checkouts: new Map<string, string[]>(),
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  Alert: { alert: mocks.alert },
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button disabled={disabled} onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => AsyncResult.success({}),
  useAtomSet: () => () => {},
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("./components/AutoSettleDaysField", () => ({ AutoSettleDaysField: () => null }));
vi.mock("./components/IssueTrackerSection", () => ({ IssueTrackerSection: () => null }));
vi.mock("./components/SourceControlProvidersSection", () => ({
  SourceControlProvidersSection: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (id: string) => !mocks.readOnly.has(id),
  readEnvironmentScope: (id: string) => !mocks.readOnly.has(id),
  useEnvironmentsWithScope: () =>
    new Set(
      mocks.targets
        .map((target) => target.environmentId)
        .filter((environmentId) => !mocks.readOnly.has(environmentId)),
    ),
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { updateSettings: {} } }));
vi.mock("../../state/environments", () => ({ useEnvironments: () => ({ environments: [] }) }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.updateSettings,
}));
vi.mock("../threads/thread-settings-options", () => ({
  RUNTIME_MODE_CHOICES: [],
  withManagedRuntimeModeLimits: (choices: readonly unknown[]) => choices,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: Children,
  AppTextInput: ({
    accessibilityLabel,
    editable,
    value,
    onChangeText,
  }: {
    accessibilityLabel: string;
    editable?: boolean;
    value: string;
    onChangeText: (next: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      disabled={editable === false}
      value={value}
      onInput={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({
    title: "Filter",
    icon: "line.3.horizontal.decrease.circle",
    items: [],
  }),
}));
vi.mock("./components/DatabaseStorageNotice", () => ({ DatabaseStorageNotice: () => null }));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: ({ title, children }: { title?: string; children?: ReactNode }) => (
    <section data-section={title}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  ),
}));
vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({
    label,
    disabled,
    selected,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    selected: boolean;
    onPress: () => void;
  }) => (
    <button data-choice={label} aria-pressed={selected} disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    disabled,
    onValueChange,
  }: {
    label: string;
    value: boolean | null;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-checked={value ?? "mixed"}
      disabled={disabled}
      onClick={() => onValueChange(!value)}
    >
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("./components/BranchNamingSettings", () => ({
  BranchNamingSettings: (props: { onChange: (patch: ServerSettingsPatch) => void }) => {
    mocks.branchNaming.onChange = props.onChange;
    return <div>Branch naming settings</div>;
  },
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: mocks.targets,
    projectGroups: [
      {
        key: "project",
        label: "Project",
        members: mocks.targets.flatMap(({ environmentId }) =>
          (mocks.checkouts.get(environmentId) ?? ["project", "second-checkout"]).map((id) => ({
            project: { environmentId, id, workspaceRoot: `/work/${id}` },
          })),
        ),
      },
    ],
    selectedProjectKey: mocks.projectSelected ? "project" : null,
  }),
}));

import {
  SettingsEnvironmentMaintenanceRouteScreen,
  SettingsEnvironmentSourceControlRouteScreen,
  SettingsThreadsRouteScreen,
  SettingsWorktreesRouteScreen,
} from "./SettingsServerControlsRouteScreen";

function environment(environmentId: string, label: string, settings: Partial<ServerSettings> = {}) {
  return {
    environmentId,
    label,
    connection: { phase: "connected" },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultAutoPull: false,
        sidebarAutoSettleOnMerge: false,
        ...settings,
      },
      environment: {
        capabilities: {
          projectSettingsOverrides: true,
          threadAutoSettlement: true,
          threadRestartContinuation: true,
        },
      },
    },
  };
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.targets = [environment("local", "Local")];
  mocks.projectSelected = false;
  mocks.checkouts.clear();
  mocks.readOnly = new Set();
  mocks.alert.mockReset();
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(AsyncResult.success(undefined));
});

afterEach(() => {
  act(() => root.unmount());
});

describe("threads page response and layout settings", () => {
  const server = (settings: Partial<ServerSettings> = {}) =>
    environment("server", "Server", settings);
  const projectId = ProjectId.make("project");
  const laptopProjectId = ProjectId.make("laptop-project");
  const selectProject = () => {
    mocks.projectSelected = true;
    mocks.checkouts.set("server", [projectId]);
    mocks.checkouts.set("laptop", [laptopProjectId]);
  };
  const renderThreads = () => act(() => root.render(<SettingsThreadsRouteScreen />));

  it("offers realtime and smooth output next to the finished-turn modes", () => {
    mocks.targets = [server()];
    renderThreads();
    const labels = [
      ...container.querySelectorAll(
        '[data-section="Response streaming"] [data-choice], [data-section="Conversation structure"] [data-choice]',
      ),
    ].map((row) => row.getAttribute("data-choice"));
    expect(labels).toEqual([
      "After the turn",
      "Finished paragraphs",
      "Real-time output",
      "Smooth output",
      "Current layout",
      "Restructured",
    ]);
  });

  it("writes smooth output with the restructured layout it needs", async () => {
    mocks.targets = [server()];
    renderThreads();
    await act(async () => button("Smooth output").click());
    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "server",
      input: { patch: { responseStreamingMode: "smooth", conversationStructure: "restructured" } },
    });
  });

  it("leaves smooth output when the current layout is chosen", async () => {
    mocks.targets = [
      server({ conversationStructure: "restructured", responseStreamingMode: "smooth" }),
    ];
    renderThreads();
    await act(async () => button("Current layout").click());
    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "server",
      input: { patch: { conversationStructure: "default", responseStreamingMode: "realtime" } },
    });
  });

  it("writes the layout per selected checkout at project scope", async () => {
    mocks.targets = [server(), environment("laptop", "Laptop")];
    selectProject();
    renderThreads();
    await act(async () => button("Smooth output").click());
    const layout = { responseStreamingMode: "smooth", conversationStructure: "restructured" };
    expect(mocks.updateSettings.mock.calls).toEqual([
      [
        {
          environmentId: "server",
          input: { patch: { projectSettingsOverrides: { [projectId]: layout } } },
        },
      ],
      [
        {
          environmentId: "laptop",
          input: { patch: { projectSettingsOverrides: { [laptopProjectId]: layout } } },
        },
      ],
    ]);
  });

  it("uses defaults to clear every layout and smooth output override key", async () => {
    mocks.targets = [
      server({
        projectSettingsOverrides: {
          [projectId]: {
            smoothTextYieldDurationMs: 250,
            smoothTextFadeDurationMs: 120,
            footnotesAutoCollapse: true,
            conversationStructure: "restructured",
            responseStreamingMode: "smooth",
            defaultAutoPull: true,
          },
        },
      }),
    ];
    selectProject();
    renderThreads();
    const reset = button("Use defaults");
    expect(reset.disabled).toBe(false);
    await act(async () => reset.click());
    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "server",
      input: { patch: { projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } } } },
    });
  });

  it("still detects the layout reset when only a smooth tuning key is overridden", () => {
    mocks.targets = [
      server({ projectSettingsOverrides: { [projectId]: { smoothTextYieldDurationMs: 250 } } }),
    ];
    selectProject();
    renderThreads();
    expect(button("Use defaults").disabled).toBe(false);
  });

  it("disables the choices without the settings write scope", async () => {
    mocks.readOnly.add("server");
    mocks.targets = [server()];
    renderThreads();
    const realtime = button("Real-time output");
    expect(realtime.disabled).toBe(true);
    await act(async () => realtime.click());
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("refuses environment-wide keys at project scope", () => {
    mocks.targets = [server()];
    selectProject();
    act(() => root.render(<SettingsEnvironmentMaintenanceRouteScreen />));
    expect(button("Check provider updates").disabled).toBe(true);
  });
});

function button(label: string) {
  const control = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  expect(control, `button ${label}`).toBeDefined();
  return control!;
}

describe("no-project chats base directory", () => {
  const target = (directory = "", locked = false) => {
    const server = environment("server", "env-server", { scratchBaseDirectory: directory });
    return {
      ...server,
      serverConfig: {
        ...server.serverConfig,
        scratchWorkspaceRoot: "/scratch",
        ...(locked && { managedPolicy: { lockedSettings: ["scratchBaseDirectory"] } }),
      },
    };
  };
  const directoryInput = () =>
    container.querySelector<HTMLInputElement>(
      '[aria-label="No-project chats base directory on env-server"]',
    );
  function typeDirectory(value: string) {
    const input = directoryInput();
    expect(input).not.toBeNull();
    act(() => {
      input!.value = value;
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows the no-project chats base directory on an environment that supports scratch folders", () => {
    mocks.targets = [target()];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    expect(container.textContent).toContain("No-project chats");
    expect(directoryInput()).not.toBeNull();
  });

  it("saves a new no-project chats base directory", async () => {
    mocks.targets = [target()];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    typeDirectory("/srv/scratch");
    await act(async () => button("Save").click());
    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "server",
      input: { patch: { scratchBaseDirectory: "/srv/scratch" } },
    });
  });

  it("clears the base directory back to the default scratch folder", async () => {
    mocks.targets = [target("/srv/scratch")];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    await act(async () => button("Use default").click());
    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "server",
      input: { patch: { scratchBaseDirectory: "" } },
    });
  });

  it("hides the base directory on a project scope", () => {
    mocks.targets = [target()];
    mocks.projectSelected = true;
    act(() => root.render(<SettingsThreadsRouteScreen />));
    expect(container.textContent).not.toContain("No-project chats");
    expect(directoryInput()).toBeNull();
  });

  it("hides the base directory when the environment cannot host scratch folders", () => {
    mocks.targets = [environment("server", "env-server")];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    expect(container.textContent).not.toContain("No-project chats");
    expect(directoryInput()).toBeNull();
  });

  it.each(["read-only session", "managed setting"])(
    "prevents editing and resetting a %s",
    async (reason) => {
      mocks.targets = [target("/srv/scratch", reason === "managed setting")];
      if (reason === "read-only session") mocks.readOnly.add("server");
      act(() => root.render(<SettingsThreadsRouteScreen />));
      expect(directoryInput()?.disabled).toBe(true);
      const reset = button("Use default");
      expect(reset.disabled).toBe(true);
      await act(async () => reset.click());
      expect(mocks.updateSettings).not.toHaveBeenCalled();
    },
  );

  it("checks the current write grant before saving a scratch directory draft", async () => {
    mocks.targets = [target()];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    typeDirectory("/srv/scratch");
    const save = button("Save");
    expect(save.disabled).toBe(false);
    mocks.readOnly.add("server");
    await act(async () => save.click());
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });
});

describe("source control page", () => {
  it("keeps the agent credit controls", () => {
    act(() => root.render(<SettingsEnvironmentSourceControlRouteScreen />));
    expect(button("Remove agent credits when merging")).toBeDefined();
  });
});

describe("worktrees page", () => {
  it("keeps the upstream branch naming and start-from-remote controls", () => {
    act(() => root.render(<SettingsWorktreesRouteScreen />));
    expect(container.textContent).toContain("Branch naming settings");
    expect(button("Start from remote")).toBeDefined();
  });
});

describe("SettingsServerControlsRouteScreen", () => {
  it("sends a draft saved during a pending write once that write settles", async () => {
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValueOnce(pending.promise);
    act(() => root.render(<SettingsWorktreesRouteScreen />));

    act(() => mocks.branchNaming.onChange({ branchNamingMode: "custom" }));
    act(() => mocks.branchNaming.onChange({ branchNameInstructions: "Use issue IDs." }));
    expect(mocks.updateSettings).toHaveBeenCalledOnce();

    await act(async () => pending.resolve(AsyncResult.success(undefined)));

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      environmentId: "local",
      input: {
        patch: { branchNamingMode: "custom", branchNameInstructions: "Use issue IDs." },
      },
    });
  });

  it("disables auto-settle when a selected environment cannot save settings", () => {
    const remote = environment("remote", "Remote");
    // Auto-settle rows skip a server without auto-settlement, but the page still saves to it.
    remote.serverConfig.environment.capabilities.threadAutoSettlement = false;
    mocks.targets = [environment("local", "Local"), remote];
    mocks.readOnly = new Set(["remote"]);
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const autoSettle = [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
      (button) => button.textContent === "Auto-settle merged threads",
    )!;
    expect(autoSettle.disabled).toBe(true);
  });

  it("distinguishes approvals for the same tool in two checkouts on one environment", async () => {
    const remote = environment("remote", "Remote");
    const approval = {
      projectId: ProjectId.make("project"),
      instanceId: ProviderInstanceId.make("codex"),
      server: "t3-code-direct",
      tool: "delegate_task",
    } as const;
    const second = { ...approval, projectId: ProjectId.make("second-checkout") };
    remote.serverConfig.settings.codexMcpToolApprovals = [approval, second];
    mocks.targets = [environment("local", "Local"), remote];
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const header = container.querySelector<HTMLButtonElement>(
      'button[aria-label="T3 Code tools, 2 always allowed"]',
    )!;
    expect(container.textContent).not.toContain("delegate_task");
    act(() => header.click());
    const revoke = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Revoke approval for delegate_task · /work/second-checkout · Codex · Remote"]',
    )!;
    await act(async () => revoke.click());

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "remote",
      input: { patch: { revokeCodexMcpToolApprovals: [second] } },
    });
  });

  it("resets only visible approvals in one write per environment", async () => {
    const local = environment("local", "Local");
    const remote = environment("remote", "Remote");
    const delegate = {
      projectId: ProjectId.make("project"),
      instanceId: ProviderInstanceId.make("codex"),
      server: "t3-code-direct",
      tool: "delegate_task",
    } as const;
    const schedule = { ...delegate, server: "t3-code", tool: "schedule_task" } as const;
    local.serverConfig.settings.codexMcpToolApprovals = [
      delegate,
      schedule,
      { ...delegate, projectId: ProjectId.make("another-project") },
    ];
    remote.serverConfig.settings.codexMcpToolApprovals = [schedule];
    mocks.targets = [local, remote];
    mocks.projectSelected = true;
    act(() => root.render(<SettingsThreadsRouteScreen />));
    const header = container.querySelector<HTMLButtonElement>(
      'button[aria-label="T3 Code tools, 3 always allowed"]',
    )!;
    act(() => header.click());
    const reset = container.querySelector<HTMLButtonElement>('button[aria-label="Reset all"]')!;
    await act(async () => reset.click());
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: "local",
      input: { patch: { revokeCodexMcpToolApprovals: [delegate, schedule] } },
    });
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: "remote",
      input: { patch: { revokeCodexMcpToolApprovals: [schedule] } },
    });
  });
});
