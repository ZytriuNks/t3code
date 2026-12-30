import "../../test/withoutLocalDiscovery";
import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ThreadId, NodeId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, render } from "../../test/render";
import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { makeThreadFixture, makeThreadProjectionFixture } from "~/test-fixtures";
import {
  environmentThreadShells,
  environmentThreadStateAtom,
  threadFamilies,
} from "../state/threads";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { ThreadAgentsPanel, type ThreadAgentsPanelProps } from "./ThreadAgentsPanel";
import SideThreadPane from "./chat/SideThreadPane";

const environmentId = EnvironmentId.make("environment-test");
const threadId = ThreadId.make("thread-parent");
const childThreadId = ThreadId.make("thread-child");
const parent = scopeThreadRef(environmentId, threadId);
const childShell = (id = childThreadId) =>
  makeThreadFixture({ id, environmentId, title: "Review child" });

function projectionWithSubagent(
  overrides: Record<string, unknown> = {},
): OrchestrationV2ThreadProjection {
  const projection = makeThreadProjectionFixture();
  return {
    ...projection,
    thread: { ...projection.thread, id: threadId },
    subagents: [
      {
        id: NodeId.make("agent-1"),
        threadId,
        runId: null,
        parentNodeId: NodeId.make("parent"),
        origin: "app_owned",
        createdBy: "agent",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerThreadId: null,
        nativeTaskRef: null,
        result: null,
        startedAt: null,
        completedAt: null,
        updatedAt: projection.updatedAt,
        childThreadId,
        title: "Subagent: review",
        prompt: "Review the changes",
        status: "running",
        model: "gpt-6",
        driver: ProviderDriverKind.make("codex"),
        ...overrides,
      },
    ],
  } as OrchestrationV2ThreadProjection;
}

function shellWithTasks(
  pendingBackgroundTasks: ReadonlyArray<{ taskId: string; description?: string }>,
): EnvironmentThreadShell {
  return { ...makeThreadFixture(parent), pendingBackgroundTasks } as EnvironmentThreadShell;
}

async function setup(
  options: Partial<ThreadAgentsPanelProps> = {},
  shells: ReadonlyArray<EnvironmentThreadShell> = [],
) {
  await using stack = new AsyncDisposableStack();
  const state = useRightPanelStore.getState();
  stack.defer(() => {
    useRightPanelStore.setState(state, true);
  });
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().open(parent, "agents");
  const onOpenThread = vi.fn();
  const props = {
    environmentId,
    threadId,
    projection: projectionWithSubagent(),
    shell: shellWithTasks([]),
    onOpenThread,
    ...options,
  };
  const ids = [
    threadId,
    ...new Set((props.projection?.subagents ?? []).flatMap((agent) => agent.childThreadId ?? [])),
  ];
  const registry = stack.adopt(
    AtomRegistry.make({
      initialValues: [
        Atom.initialValue(environmentThreadShells.visibleThreadShellsAtom, shells, {
          skipInitialRun: true,
        }),
        ...ids.map((id) =>
          Atom.initialValue(
            environmentThreadStateAtom(environmentId, id),
            AsyncResult.success(
              id === threadId && props.projection
                ? {
                    ...EMPTY_ENVIRONMENT_THREAD_STATE,
                    status: "live" as const,
                    data: Option.some(props.projection),
                  }
                : EMPTY_ENVIRONMENT_THREAD_STATE,
            ),
            { skipInitialRun: true },
          ),
        ),
        Atom.initialValue(
          threadFamilies.familyAtom(environmentId, threadId),
          AsyncResult.success({
            snapshotSequence: 1,
            threads: shells.map((shell) => shell.source),
          }),
          { skipInitialRun: true },
        ),
      ],
    }),
    (registry) => registry.dispose(),
  );
  const container = document.createElement("div");
  container.style.cssText = "width:480px;height:600px";
  const screen = stack.use(
    await render(
      <RegistryContext value={registry}>
        <ThreadAgentsPanel {...props} />
      </RegistryContext>,
      { container },
    ),
  );
  const active = () =>
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, parent);
  const showSelected = async () => {
    const surface = active();
    if (surface?.kind !== "thread") throw new Error("No child tab selected");
    await screen.rerender(
      <RegistryContext value={registry}>
        <SideThreadPane
          key={surface.id}
          parentRef={parent}
          surface={surface}
          parentPanel={{ hostRef: parent, openToolDiff: vi.fn(), runShellCommand: vi.fn() }}
          onClose={() => {}}
        />
      </RegistryContext>,
    );
  };
  const ready = (id: ThreadId) =>
    act(() => {
      const projection = makeThreadProjectionFixture();
      registry.ensureNode(environmentThreadStateAtom(environmentId, id)).setInitialValue(
        AsyncResult.success({
          ...EMPTY_ENVIRONMENT_THREAD_STATE,
          status: "live",
          data: Option.some({
            ...projection,
            thread: { ...projection.thread, id, title: `Conversation ${id}` },
          }),
        }),
      );
    });
  const owned = stack.move();
  return {
    screen,
    onOpenThread,
    active,
    showSelected,
    ready,
    registry,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}
const roster = (container: HTMLElement) =>
  container.querySelector<HTMLDivElement>("[aria-busy] > div:last-child")!;

describe("ThreadAgentsPanel", () => {
  it("renders subagents and pending background tasks and opens a child in the panel", async () => {
    await using fixture = await setup(
      { shell: shellWithTasks([{ taskId: "bg-1", description: "Run tests" }]) },
      [childShell()],
    );
    const { screen } = fixture;
    await expect.element(screen.getByRole("heading", { name: "Subagents" })).toBeVisible();
    await expect.element(screen.getByRole("heading", { name: "Background tasks" })).toBeVisible();
    expect(screen.container.querySelectorAll("button")).toHaveLength(2);
    await screen.getByRole("button", { name: /review/ }).click();
    expect(fixture.active()).toEqual({
      kind: "thread",
      id: `thread:${childThreadId}`,
      threadId: childThreadId,
    });
    await fixture.showSelected();
    await fixture.ready(childThreadId);
    await expect
      .element(screen.getByTestId("side-thread-pane"))
      .toHaveAttribute("data-side-chat-pane", childThreadId);
    await expect
      .element(screen.getByRole("heading", { name: `Conversation ${childThreadId}` }))
      .toBeVisible();
    expect(fixture.onOpenThread).not.toHaveBeenCalled();
  });

  it("keeps the list mounted when an unlisted child opens in a separate thread tab", async () => {
    await using fixture = await setup();
    const { screen } = fixture;
    const original = roster(screen.container);
    await screen.getByRole("button", { name: /review/ }).click();
    expect(fixture.active()).toMatchObject({ kind: "thread", threadId: childThreadId });
    expect(original.hidden).toBe(false);
    await fixture.ready(childThreadId);
    useRightPanelStore.getState().activateSurface(parent, "agents");
    expect(fixture.active()?.kind).toBe("agents");
    expect(roster(screen.container)).toBe(original);
    await screen.getByRole("button", { name: /review/ }).click();
    expect(fixture.active()).toMatchObject({ kind: "thread", threadId: childThreadId });
  });

  it("keeps the list visible until the background conversation is ready, then switches the pane", async () => {
    await using fixture = await setup({
      projection: null,
      shell: shellWithTasks([{ taskId: "bg-1" }]),
    });
    const { screen } = fixture;
    const original = roster(screen.container);
    await screen.getByRole("button").click();
    expect(roster(screen.container)).toBe(original);
    expect(original.hidden).toBe(false);
    const layer = screen.container.querySelector<HTMLDivElement>("[aria-hidden][inert]")!;
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(screen.container.querySelector("[aria-busy=true]")).not.toBeNull();
    await fixture.ready(threadId);
    expect(screen.container.textContent).toContain("No messages yet");
    expect(screen.container.querySelector('[data-timeline-empty="true"]')).not.toBeNull();
    await expect.element(screen.getByRole("button", { name: "Back to agents" })).toBeVisible();
    expect(original.hidden).toBe(true);
    expect(layer.getAttribute("aria-hidden")).toBe("false");
    expect(layer.inert).toBe(false);
    expect(screen.container.querySelector("[aria-busy=false]")).not.toBeNull();
    await screen.getByRole("button", { name: "Back to agents" }).click();
    expect(roster(screen.container)).toBe(original);
    expect(original.hidden).toBe(false);
    expect(screen.container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
    // 再次打开时原投影可能仍在缓存中。明确模拟等待下一次投影，不能用点击耗时判断就绪。
    await act(() => {
      fixture.registry
        .ensureNode(environmentThreadStateAtom(environmentId, threadId))
        .setInitialValue(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE));
    });
    await screen.getByRole("button").click();
    expect(original.hidden).toBe(false);
    expect(screen.container.querySelector("[aria-busy=true]")).not.toBeNull();
    await fixture.ready(threadId);
    await expect.element(screen.getByRole("button", { name: "Back to agents" })).toBeVisible();
    expect(original.hidden).toBe(true);
  });

  it("ignores readiness from a replaced selection while the next child is loading", async () => {
    const second = ThreadId.make("thread-child-2");
    const projection = projectionWithSubagent();
    await using fixture = await setup(
      {
        projection: {
          ...projection,
          subagents: [
            ...projection.subagents,
            {
              ...projection.subagents[0]!,
              id: NodeId.make("agent-2"),
              title: "Second",
              childThreadId: second,
            },
          ],
        },
      },
      [childShell(), childShell(second)],
    );
    const { screen } = fixture;
    await screen.getByRole("button", { name: /review/ }).click();
    expect(fixture.active()).toMatchObject({ threadId: childThreadId });
    await screen.getByRole("button", { name: /Second/ }).click();
    await fixture.showSelected();
    await fixture.ready(childThreadId);
    expect(fixture.active()).toMatchObject({ threadId: second });
    expect(screen.container.textContent).not.toContain(`Conversation ${childThreadId}`);
    await fixture.ready(second);
    await expect
      .element(screen.getByRole("heading", { name: `Conversation ${second}` }))
      .toBeVisible();
    await fixture.ready(childThreadId);
    expect(fixture.active()).toMatchObject({ threadId: second });
    expect(screen.container.textContent).toContain(`Conversation ${second}`);
  });

  it("keeps a subagent row disabled when its child shell is missing from the settled family", async () => {
    await using fixture = await setup({
      projection: projectionWithSubagent({ status: "completed" }),
    });
    expect(fixture.screen.container.querySelectorAll('[aria-disabled="true"]')).toHaveLength(1);
    expect(fixture.screen.container.querySelectorAll("button")).toHaveLength(0);
  });

  it("does not expose an inherited task as a live child in the fork", async () => {
    await using fixture = await setup(
      { projection: projectionWithSubagent({ threadId: ThreadId.make("source") }) },
      [childShell()],
    );
    expect(fixture.screen.getByRole("button", { name: /review/ }).elements()).toHaveLength(0);
    expect(fixture.active()?.kind).toBe("agents");
  });

  it("updates child model traits without inheriting the parent model", async () => {
    const child = makeThreadFixture({
      id: childThreadId,
      environmentId,
      title: "Review child",
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.1-sol",
        options: [
          { id: "reasoningEffort", value: "high" },
          { id: "serviceTier", value: "priority" },
        ],
      },
    });
    await using fixture = await setup({}, [child]);
    const { screen } = fixture;
    const row = screen.getByRole("button", { name: /review/ });
    expect(row.element().textContent).toMatch(/Codex · gpt-6.1-sol.*Fast.*high.*Working/);
    await act(() =>
      fixture.registry.ensureNode(environmentThreadShells.visibleThreadShellsAtom).setInitialValue([
        {
          ...child,
          modelSelection: {
            ...child.modelSelection,
            options: [
              { id: "reasoningEffort", value: "low" },
              { id: "serviceTier", value: "default" },
            ],
          },
        },
      ]),
    );
    expect(row.element().textContent).toContain("low");
    expect(screen.container.textContent).not.toContain("Fast");
  });
  it("does not duplicate a subagent's native task in the background roster", async () => {
    const projection = {
      ...projectionWithSubagent({ nativeTaskRef: { nativeId: "native-agent" } }),
      turnItems: [
        { type: "subagent", id: "item-agent", nativeItemRef: { nativeId: "native-agent" } },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    await using fixture = await setup(
      {
        projection,
        shell: shellWithTasks([
          { taskId: "native-agent", description: "Duplicate agent" },
          { taskId: "command-1", description: "Run command" },
        ]),
      },
      [childShell()],
    );
    const { screen } = fixture;
    expect(screen.container.querySelectorAll("button")).toHaveLength(2);
    await expect.element(screen.getByRole("button", { name: /Run command/ })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Duplicate agent");
  });
  it("opens background work in the panel and returns to the list", async () => {
    await using fixture = await setup({
      projection: null,
      shell: shellWithTasks([{ taskId: "command-1", description: "Run command" }]),
    });
    const { screen } = fixture;
    await screen.getByRole("button").click();
    await fixture.ready(threadId);
    await expect
      .element(screen.getByText("Background task · Working", { exact: true }))
      .toBeVisible();
    expect(fixture.onOpenThread).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Back to agents" }).click();
    await expect.element(screen.getByRole("heading", { name: "Background tasks" })).toBeVisible();
  });
  it("shows a stable empty state when no work is present", async () => {
    await using fixture = await setup({ projection: null });
    await expect
      .element(fixture.screen.getByText("No agents or background tasks", { exact: true }))
      .toBeVisible();
  });
});
