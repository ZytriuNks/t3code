import { settingsEnvironment } from "../../test/settingsEnvironment";
import { ENVIRONMENT_ID as environmentId, makeServerConfig } from "../../test/serverConfig";
import { RegistryContext } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  ThreadSyncError,
} from "@t3tools/client-runtime/state/threads";
import {
  use,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { act, render as renderScreen } from "../../test/render";
import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  environmentThreadShells,
  environmentThreadStateAtom,
  threadEnvironment,
  threadFamilies,
} from "~/state/threads";
import { orchestrationEnvironment } from "~/state/orchestration";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./chat/timelineRowContext";
import {
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  MessageId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import * as DateTime from "effect/DateTime";
import {
  makeThreadFixture,
  makeThreadProjectionFixture,
  makeStreamingTimelineFixture,
} from "../test-fixtures";
import {
  SubagentConversationOverlay,
  useSubagentConversation,
} from "./SubagentConversationOverlay";
import { SubagentConversationPanel, subagentTimelineActivity } from "./SubagentConversationPanel";
import { ThreadAgentsPanel } from "./ThreadAgentsPanel";
import { SubagentOverlayContext, useSideThreadTrigger } from "../hooks/useSideThreadTrigger";
import { ensureLocalApi } from "../localApi";
import { ChatCanvasContext } from "./chat/ChatCanvasContext";
import { resolveChatCanvasLayout } from "./chat/chatCanvasLayout";
import { ThreadDetailsPanel } from "./chat/ThreadDetailsPanel";
import { PopoverCreateHandle as createPopoverHandle } from "./ui/popover";
import { RightPanelTabs } from "./RightPanelTabs";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";

const base = makeThreadProjectionFixture();
const v2Projection = { ...base, thread: { ...base.thread, id: ThreadId.make("child-1") } };

function setup() {
  const state = {
    shells: [] as ReturnType<typeof makeThreadFixture>[],
    parentProjection: null as OrchestrationV2ThreadProjection | null,
    projection: null as
      | (Partial<OrchestrationV2ThreadProjection> & {
          text: string;
          streaming?: boolean;
        })
      | null,
    status: "synchronizing" as "cached" | "synchronizing" | "live" | "deleted",
    error: Option.none<ThreadSyncError>(),
    listHidden: false,
    codePending: false,
    codeOffscreen: false,
    load: null as (() => void) | null,
    get activity() {
      const activity = subagentTimelineActivity(
        this.projection ? { ...v2Projection, ...this.projection } : null,
      );
      expect(this.committed?.isWorking).toBe(activity.isWorking);
      expect(this.committed?.latestRunId).toBe(activity.latestRun?.runId ?? null);
      return {
        ...activity,
        activeTurnInProgress: this.committed?.isWorking,
        liveFollowEnabled: this.committed?.liveFollowEnabled,
      };
    },
    committed: null as null | {
      isWorking: boolean;
      latestRunId: RunId | null;
      liveFollowEnabled: boolean;
    },
  };

  type Row = { id: string };
  // 只控制第三方虚拟列表的首次 onLoad 和可见性；行、状态和 Markdown 都由实际时间线渲染。
  function renderList(
    props: {
      data: Row[];
      renderItem: (input: { item: Row }) => ReactNode;
      keyExtractor: (item: Row) => string;
      ListHeaderComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
      onLoad: () => void;
      onScroll: () => void;
    },
    ref: Ref<LegendListRef>,
  ) {
    const scroll = useRef<HTMLDivElement>(null);
    const rows = useRef(props.data);
    const activity = use(TimelineRowActivityCtx);
    const shared = use(TimelineRowCtx);
    useLayoutEffect(() => {
      rows.current = props.data;
      state.load = props.onLoad;
      state.committed = {
        isWorking: activity.isWorking,
        latestRunId: activity.latestRunId,
        liveFollowEnabled: shared.liveFollowEnabled,
      };
      return () => {
        state.load = null;
      };
    });
    useImperativeHandle(ref, () => {
      const element = scroll.current!;
      return {
        getScrollableNode: () => element,
        cancelScroll() {},
        anchorVisibleContent() {},
        setItemSize() {},
        getState: () => ({
          data: rows.current,
          contentLength: element.scrollHeight,
          scrollLength: element.clientHeight,
          scroll: element.scrollTop,
          sizes: new Map(),
          listen: () => () => {},
          positionAtIndex: () => 0,
          sizeAtIndex: () => element.scrollHeight,
          elementAtIndex: () => element.querySelector("[data-timeline-row-id]"),
          indexByKey: () => 0,
        }),
        scrollToEnd: async () => {
          element.scrollTop = element.scrollHeight;
        },
        scrollToOffset: async ({ offset }: { offset: number }) => {
          element.scrollTop = offset;
        },
        scrollToIndex: async () => {},
      } as unknown as LegendListRef;
    }, []);
    return (
      <div
        data-testid="list-content"
        ref={scroll}
        style={{ height: "100%", overflow: "auto", opacity: state.listHidden ? 0 : 1 }}
        onScroll={props.onScroll}
      >
        {props.ListHeaderComponent}
        {props.data.map((item) => (
          <div key={props.keyExtractor(item)}>{props.renderItem({ item })}</div>
        ))}
        {props.ListFooterComponent}
      </div>
    );
  }

  function threadState(id: ThreadId) {
    const raw = state.projection;
    const thread = raw?.thread ?? v2Projection.thread;
    const message = raw?.messages?.[0];
    const item = {
      ...makeStreamingTimelineFixture().base("reply", RunId.make("app-run"), 1),
      type: "assistant_message" as const,
      messageId: message?.id ?? MessageId.make("child-message"),
      threadId: id,
      nodeId: message?.nodeId ?? null,
      runId: raw?.nodes?.[0]?.runId ?? null,
      text: raw?.text ?? "",
      streaming: raw?.streaming ?? false,
      status: raw?.streaming ? ("running" as const) : ("completed" as const),
      completedAt: raw?.streaming ? null : nativeStartedAt,
    };
    const projection: OrchestrationV2ThreadProjection = {
      ...v2Projection,
      ...raw,
      thread: { ...thread, id },
      messages: message
        ? [{ ...message, threadId: id, text: item.text, streaming: item.streaming }]
        : [],
      turnItems: item.text ? [item] : [],
      visibleTurnItems: item.text
        ? [{ position: 0, visibility: "local", sourceThreadId: id, sourceItemId: item.id, item }]
        : [],
    };
    const data =
      id === "parent"
        ? state.parentProjection
        : !id.startsWith("child-") || raw === null
          ? null
          : projection;
    return AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      status: state.status,
      error: state.error,
      data: Option.fromNullishOr(data),
    });
  }

  async function render(ui: ReactNode, options: { container: HTMLElement }) {
    await using stack = new AsyncDisposableStack();
    const seed = <A,>(atom: Atom.Atom<A>, value: A) =>
      Atom.initialValue(atom, value, { skipInitialRun: true });
    const shells = state.shells.map((shell) => shell.source);
    const ids = ["child-1", "child-2", "parent", "other-parent"].map((id) => ThreadId.make(id));
    const { registry } = stack.use(
      settingsEnvironment({
        serverConfig: makeServerConfig([], false, {
          responseStreamingMode: "smooth",
          conversationStructure: "restructured",
          smoothTextFadeDurationMs: 0,
        }),
        initialValues: [
          seed(threadEnvironment.snapshotAtom(environmentId), {
            schemaVersion: 1,
            snapshotSequence: 1,
            projects: [],
            threads: shells,
            archivedThreads: [],
          }),
          seed(environmentThreadShells.visibleThreadShellsAtom, state.shells),
          seed(
            orchestrationEnvironment.archivedShellSnapshot({ environmentId, input: {} }),
            AsyncResult.success({
              schemaVersion: 1,
              snapshotSequence: 1,
              projects: [],
              threads: [],
            }),
          ),
          ...ids.flatMap((id) => [
            seed(environmentThreadStateAtom(environmentId, id), threadState(id)),
            seed(
              threadFamilies.familyAtom(environmentId, id),
              AsyncResult.success({ snapshotSequence: 1, threads: shells }),
            ),
            seed(
              environmentThreadShells.threadShellAtom(threadRef(id)),
              state.shells.find((shell) => shell.id === id) ?? null,
            ),
          ]),
        ],
      }),
    );
    const wrap = (node: ReactNode) => <RegistryContext value={registry}>{node}</RegistryContext>;
    const screen = stack.use(await renderScreen(wrap(ui), options));
    const owned = stack.move();
    return {
      ...screen,
      rerender: (next: ReactNode) =>
        act(async () => {
          for (const id of ids)
            registry
              .ensureNode(environmentThreadStateAtom(environmentId, id))
              .setInitialValue(threadState(id));
          await screen.rerender(wrap(next));
        }),
      [Symbol.asyncDispose]: () => owned.disposeAsync(),
    };
  }

  const list = LegendList as unknown as { type: { render: typeof renderList } };
  const control = vi.spyOn(list.type, "render").mockImplementation(renderList);
  const { byThreadKey, threadPanelVisibilityByThreadKey } = useRightPanelStore.getState();
  return {
    state,
    render,
    renderPanel,
    finishLayout,
    [Symbol.dispose]() {
      control.mockRestore();
      useRightPanelStore.setState({ byThreadKey, threadPanelVisibilityByThreadKey });
    },
  };

  async function renderPanel(mode: "overlay" | "sidebar", props: Partial<Props> = {}) {
    const node = (next: Partial<Props> = {}) => (
      <SubagentConversationPanel
        threadRef={threadRef("child-1")}
        mode={mode}
        onClose={() => undefined}
        {...props}
        {...next}
      />
    );
    const screen = await render(node(), { container: sizedContainer() });
    return { ...screen, update: (next: Partial<Props> = {}) => screen.rerender(node(next)) };
  }
  async function finishLayout(container: HTMLElement) {
    if (state.codePending) {
      const pending = document.createElement("pre");
      pending.dataset.markdownCodePending = "";
      pending.textContent = "Pending code";
      const row = findElement(container, "[data-timeline-root]");
      if (state.codeOffscreen) {
        // Keep the pending block below the viewport without moving the list's end pin.
        const clipped = document.createElement("div");
        clipped.style.cssText = "height: 1px; overflow: clip; display: flow-root";
        pending.style.marginTop = "900px";
        clipped.append(pending);
        row.append(clipped);
      } else row.append(pending);
    }
    if (container.querySelector('[data-timeline-empty="true"]')) return;
    expect(state.load).not.toBeNull();
    await act(() => state.load!());
  }
}
function sizedContainer() {
  const container = document.createElement("div");
  container.style.cssText = "display:flex;width:360px;height:500px;position:relative";
  return container;
}

function threadRef(id: string): ScopedThreadRef {
  return { environmentId, threadId: ThreadId.make(id) };
}

type Props = ComponentProps<typeof SubagentConversationPanel>;
type ThreadDetailsPanelProps = ComponentProps<typeof ThreadDetailsPanel>;

function findElement(container: HTMLElement, selector: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}
function isReady(container: HTMLElement) {
  return (
    findElement(container, "[data-subagent-conversation-panel]").getAttribute("aria-hidden") ===
    "false"
  );
}
async function expectReady(container: HTMLElement) {
  await vi.waitFor(() => expect(isReady(container)).toBe(true));
}

const nativeStartedAt = DateTime.makeUnsafe("2026-10-16T01:00:00.000Z");
const partialLink = "Read [label](https://exa";
type ExecutionNode = OrchestrationV2ThreadProjection["nodes"][number];

function rootTurn(overrides: Partial<ExecutionNode> = {}): ExecutionNode {
  return {
    id: NodeId.make("native-root"),
    threadId: v2Projection.thread.id,
    runId: null,
    parentNodeId: null,
    rootNodeId: NodeId.make("native-root"),
    kind: "root_turn",
    status: "running",
    countsForRun: false,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: nativeStartedAt,
    completedAt: null,
    ...overrides,
  };
}

function nativeProjection(nodes: readonly ExecutionNode[] = [rootTurn()]) {
  return {
    text: partialLink,
    streaming: true,
    thread: {
      ...v2Projection.thread,
      creationSource: "provider" as const,
      lineage: {
        parentThreadId: ThreadId.make("native-parent"),
        relationshipToParent: "subagent" as const,
        rootThreadId: ThreadId.make("native-parent"),
      },
      activeProviderThreadId: ProviderThreadId.make("native-child"),
    },
    nodes,
    messages: [
      {
        id: MessageId.make("native-message"),
        threadId: v2Projection.thread.id,
        runId: null,
        nodeId: NodeId.make("native-root"),
        role: "assistant" as const,
        text: partialLink,
        attachments: [],
        streaming: true,
        createdAt: nativeStartedAt,
        updatedAt: nativeStartedAt,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
      },
    ],
  };
}

function markdownBody(container: HTMLElement) {
  return findElement(container, "[data-timeline-root] p").textContent;
}

describe("native subagent streaming activity", () => {
  it.each(["completed", "interrupted", "failed", "cancelled", "rolled_back", "idle"] as const)(
    "buffers consecutive native fragments until the turn is %s, then releases the suffix",
    async (terminalStatus) => {
      using fixture = setup();
      const { state, renderPanel } = fixture;
      state.status = "live";
      state.projection = nativeProjection([rootTurn({ status: "pending", startedAt: null })]);
      await using view = await renderPanel("sidebar");
      expect(markdownBody(view.container)).toBe("Read label");
      expect(state.activity).toMatchObject({
        isWorking: true,
        activeTurnInProgress: true,
        activeTurnStartedAt: null,
        runningRunId: null,
        runlessWorkActive: true,
        latestRun: null,
      });

      for (const text of [partialLink, `${partialLink}mple`, `${partialLink}mple.com`]) {
        state.projection = { ...nativeProjection(), text };
        await view.update();
        expect(markdownBody(view.container)).toBe("Read label");
        expect(state.activity).toMatchObject({
          isWorking: true,
          activeTurnInProgress: true,
          activeTurnStartedAt: DateTime.formatIso(nativeStartedAt),
          runningRunId: null,
        });
      }

      // The turn terminal can arrive before the last message clears streaming.
      state.projection = {
        ...state.projection,
        nodes: [rootTurn({ status: terminalStatus, completedAt: nativeStartedAt })],
      };
      await view.update();
      expect(markdownBody(view.container)).toBe(`${partialLink}mple.com`);
      expect(state.activity).toMatchObject({
        isWorking: false,
        activeTurnInProgress: false,
        activeTurnStartedAt: null,
        runningRunId: null,
      });
      state.projection = { ...state.projection, streaming: false };
      await view.update();
      expect(markdownBody(view.container)).toBe(`${partialLink}mple.com`);
    },
  );

  it.each(["preparing", "starting", "running", "waiting", "completed"] as const)(
    "preserves the ordinary application run's %s behavior and identity",
    async (status) => {
      using fixture = setup();
      const { state, renderPanel } = fixture;
      const runId = RunId.make("app-run");
      const startedAt = DateTime.makeUnsafe("2026-10-16T02:00:00.000Z");
      state.projection = {
        ...nativeProjection([rootTurn({ runId })]),
        thread: v2Projection.thread,
        runs: [
          {
            id: runId,
            threadId: v2Projection.thread.id,
            ordinal: 1,
            providerInstanceId: v2Projection.thread.providerInstanceId,
            modelSelection: v2Projection.thread.modelSelection,
            providerThreadId: ProviderThreadId.make("native-child"),
            userMessageId: MessageId.make("user-message"),
            rootNodeId: null,
            activeAttemptId: RunAttemptId.make("app-attempt"),
            status,
            requestedAt: startedAt,
            startedAt,
            completedAt: status === "completed" ? startedAt : null,
            checkpointId: null,
            contextHandoffId: null,
          },
        ],
      };
      await using view = await renderPanel("overlay");
      const working = status === "preparing" || status === "starting" || status === "running";
      expect(markdownBody(view.container)).toBe(working ? "Read label" : partialLink);
      expect(state.activity).toMatchObject({
        isWorking: working,
        activeTurnInProgress: working,
        activeTurnStartedAt: DateTime.formatIso(startedAt),
        runningRunId: working ? runId : null,
      });
      // An unrelated runless node must not turn an ordinary waiting or
      // completed app thread into provider-native work.
      if (status === "waiting" || status === "completed") {
        state.projection = { ...state.projection, nodes: [rootTurn()] };
        await view.update();
        expect(markdownBody(view.container)).toBe(partialLink);
        expect(state.activity).toMatchObject({
          isWorking: false,
          activeTurnStartedAt: DateTime.formatIso(startedAt),
          runningRunId: null,
          runlessWorkActive: false,
          latestRun: { runId },
        });
      }
    },
  );

  it.each(["pending", "running"] as const)(
    "restores %s native work without borrowing a historical app run's identity or time",
    async (status) => {
      using fixture = setup();
      const { state, renderPanel } = fixture;
      const historicalRunId = RunId.make("historical-run");
      const before = DateTime.makeUnsafe("2026-10-16T00:00:00.000Z");
      state.projection = {
        ...nativeProjection([
          rootTurn({ status, startedAt: status === "pending" ? null : nativeStartedAt }),
        ]),
        runs: [
          {
            id: historicalRunId,
            threadId: v2Projection.thread.id,
            ordinal: 1,
            providerInstanceId: v2Projection.thread.providerInstanceId,
            modelSelection: v2Projection.thread.modelSelection,
            providerThreadId: null,
            userMessageId: MessageId.make("historical-message"),
            rootNodeId: null,
            activeAttemptId: null,
            status: "completed",
            requestedAt: before,
            startedAt: before,
            completedAt: before,
            checkpointId: null,
            contextHandoffId: null,
          },
        ],
      };
      await using view = await renderPanel("sidebar");
      expect(markdownBody(view.container)).toBe("Read label");
      expect(state.activity).toMatchObject({
        isWorking: true,
        activeTurnInProgress: true,
        activeTurnStartedAt: status === "pending" ? null : DateTime.formatIso(nativeStartedAt),
        runlessWorkActive: true,
        latestRun: null,
        runningRunId: null,
      });
      state.projection = {
        ...state.projection,
        nodes: [rootTurn({ status: "completed", completedAt: nativeStartedAt })],
      };
      await view.update();
      expect(markdownBody(view.container)).toBe(partialLink);
      expect(state.activity).toMatchObject({
        isWorking: false,
        runlessWorkActive: false,
        latestRun: { runId: historicalRunId },
        runningRunId: null,
      });
    },
  );

  it.each([false, true])(
    "uses the latest runless root and ignores app-owned or nested work (%s)",
    async (reverse) => {
      using fixture = setup();
      const { state, renderPanel } = fixture;
      const unrelated = [
        rootTurn({ id: NodeId.make("app-root"), runId: RunId.make("app-run") }),
        rootTurn({
          id: NodeId.make("nested-tool"),
          kind: "tool_call",
          parentNodeId: NodeId.make("native-root"),
        }),
      ];
      const nodes = [
        rootTurn({ id: NodeId.make("older-root") }),
        rootTurn({ status: "completed", completedAt: nativeStartedAt }),
        ...(reverse ? unrelated.toReversed() : unrelated),
      ];
      state.projection = nativeProjection(nodes);
      await using view = await renderPanel("sidebar");
      expect(markdownBody(view.container)).toBe(partialLink);
      state.projection = nativeProjection([
        ...nodes,
        rootTurn({ id: NodeId.make("current-root") }),
      ]);
      await view.update();
      expect(markdownBody(view.container)).toBe("Read label");
      // Runless root identity survives provider-session handoff or restoration.
      state.projection = {
        ...state.projection,
        thread: { ...nativeProjection().thread, activeProviderThreadId: null },
      };
      await view.update();
      expect(markdownBody(view.container)).toBe("Read label");
    },
  );

  it("does not revive a previous child's activity when switching to settled history", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.projection = nativeProjection();
    await using view = await renderPanel("sidebar");
    expect(markdownBody(view.container)).toBe("Read label");
    const restored = nativeProjection([
      rootTurn({ status: "completed", completedAt: nativeStartedAt }),
    ]);
    state.projection = {
      ...restored,
      thread: { ...restored.thread, id: ThreadId.make("child-2") },
      nodes: restored.nodes.map((node) => ({ ...node, threadId: ThreadId.make("child-2") })),
    };
    await view.update({ threadRef: threadRef("child-2") });
    expect(markdownBody(view.container)).toBe(partialLink);
    expect(state.activity).toMatchObject({ isWorking: false, runlessWorkActive: false });
    state.projection = nativeProjection();
    await view.update({ threadRef: threadRef("child-1") });
    expect(markdownBody(view.container)).toBe("Read label");
  });

  it("settles from the root status even when a stale provider turn still says running", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.projection = nativeProjection();
    await using view = await renderPanel("sidebar");
    expect(markdownBody(view.container)).toBe("Read label");
    state.projection = {
      ...nativeProjection([rootTurn({ status: "completed", completedAt: nativeStartedAt })]),
      providerTurns: [
        {
          id: ProviderTurnId.make("stale-turn"),
          providerThreadId: ProviderThreadId.make("native-child"),
          nodeId: NodeId.make("native-root"),
          runAttemptId: null,
          nativeTurnRef: null,
          ordinal: 1,
          status: "running",
          startedAt: nativeStartedAt,
          completedAt: null,
        },
      ],
    };
    await view.update();
    expect(markdownBody(view.container)).toBe(partialLink);
    expect(state.activity).toMatchObject({ isWorking: false, runlessWorkActive: false });
  });

  it("does not treat provider-created ordinary threads as native subagents", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.projection = {
      ...nativeProjection(),
      thread: { ...nativeProjection().thread, lineage: v2Projection.thread.lineage },
    };
    await using view = await renderPanel("sidebar");
    expect(markdownBody(view.container)).toBe(partialLink);
    expect(state.activity).toMatchObject({ isWorking: false, runlessWorkActive: false });
  });

  it("keeps provider-native waiting work active without inventing an app run", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.projection = nativeProjection([rootTurn({ status: "waiting" })]);
    await using view = await renderPanel("sidebar");
    expect(markdownBody(view.container)).toBe("Read label");
    expect(state.activity).toMatchObject({
      isWorking: true,
      runlessWorkActive: true,
      activeTurnStartedAt: DateTime.formatIso(nativeStartedAt),
      runningRunId: null,
      latestRun: null,
    });
  });

  it.each(["web", "mcp"] as const)(
    "does not treat %s-created threads as provider-native work",
    async (creationSource) => {
      using fixture = setup();
      const { state, renderPanel } = fixture;
      state.projection = {
        ...nativeProjection(),
        thread: { ...nativeProjection().thread, creationSource },
      };
      await using view = await renderPanel("sidebar");
      expect(markdownBody(view.container)).toBe(partialLink);
      expect(state.activity).toMatchObject({ isWorking: false, runlessWorkActive: false });
    },
  );
});

async function detach(container: HTMLElement, initialTop?: number) {
  const scroller = findElement(container, "[data-testid='list-content']");
  findElement(scroller, "[data-timeline-root]").style.minHeight = "1200px";
  scroller.scrollTop = initialTop ?? scroller.scrollHeight;
  expect(scroller.scrollTop).toBeGreaterThan(0);
  await act(() => {
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -80 }));
  });
  return scroller;
}
async function scroll(scroller: HTMLElement, top: number) {
  await act(() => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
  });
}

describe("subagent live follow", () => {
  it("re-arms when the first scroll after detaching reaches the end", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.status = "live";
    state.projection = nativeProjection();
    await using view = await renderPanel("sidebar");
    const scroller = await detach(view.container, 100);
    expect(state.activity.liveFollowEnabled).toBe(false);
    await scroll(scroller, scroller.scrollHeight);
    expect(state.activity?.liveFollowEnabled).toBe(true);
  });

  it("does not re-arm when only an embedded code scroller moves down", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.status = "live";
    state.projection = nativeProjection();
    await using view = await renderPanel("sidebar");
    const scroller = await detach(view.container);
    expect(state.activity.liveFollowEnabled).toBe(false);
    const code = document.createElement("pre");
    code.style.cssText = "height:40px;overflow:auto;position:absolute";
    code.textContent = "code\n".repeat(60);
    scroller.append(code);
    code.scrollTop = 10;
    code.dispatchEvent(new Event("scroll"));
    code.scrollTop = 100;
    expect(code.scrollTop).toBe(100);
    code.dispatchEvent(new Event("scroll"));
    await scroll(scroller, scroller.scrollTop);
    expect(state.activity?.liveFollowEnabled).toBe(false);
  });

  it("leaves follow on reader navigation and re-arms only after scrolling back down to the end", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    state.status = "live";
    state.projection = nativeProjection();
    await using view = await renderPanel("sidebar");
    expect(state.activity.liveFollowEnabled).toBe(true);
    const scroller = await detach(view.container);
    expect(state.activity.liveFollowEnabled).toBe(false);
    // 没有向下滚动的到底报告不能夺回跟随。
    await scroll(scroller, scroller.scrollTop);
    expect(state.activity?.liveFollowEnabled).toBe(false);
    await scroll(scroller, 100);
    await scroll(scroller, 300);
    expect(state.activity?.liveFollowEnabled).toBe(false);
    await scroll(scroller, scroller.scrollHeight);
    expect(state.activity?.liveFollowEnabled).toBe(true);
  });
});

describe("SubagentConversationPanel", () => {
  it.each(["overlay", "sidebar"] as const)(
    "reveals the %s pane together with the first rendered child content",
    async (mode) => {
      using fixture = setup();
      const { state, renderPanel, finishLayout } = fixture;
      await using view = await renderPanel(mode);
      expect(isReady(view.container)).toBe(false);
      expect(view.container.querySelector("[data-assistant-citation-viewport]")).toBeNull();
      state.projection = { text: "first response" };
      state.status = "cached";
      await view.update();
      expect(isReady(view.container)).toBe(false);
      await finishLayout(view.container);
      await expectReady(view.container);
      expect(view.container.textContent).toContain("first response");
    },
  );

  it.each(["overlay", "sidebar"] as const)(
    "waits for the %s list's opacity gate to open after layout",
    async (mode) => {
      using fixture = setup();
      const { state, renderPanel, finishLayout } = fixture;
      state.projection = { text: "cold response" };
      state.status = "cached";
      state.listHidden = true;
      await using view = await renderPanel(mode);
      await finishLayout(view.container);
      expect(isReady(view.container)).toBe(false);
      await act(() => {
        findElement(view.container, '[data-testid="list-content"]').style.opacity = "1";
      });
      await expectReady(view.container);
      expect(view.container.textContent).toContain("cold response");
    },
  );

  it.each(["overlay", "sidebar"] as const)(
    "waits for visible code in the %s pane but does not hide later streaming updates",
    async (mode) => {
      using fixture = setup();
      const { state, renderPanel, finishLayout } = fixture;
      state.projection = { text: "response with code" };
      state.status = "cached";
      state.codePending = true;
      await using view = await renderPanel(mode);
      await finishLayout(view.container);
      expect(isReady(view.container)).toBe(false);
      await act(() => {
        findElement(view.container, "[data-markdown-code-pending]").remove();
      });
      await expectReady(view.container);
      await act(() => {
        const pending = document.createElement("pre");
        pending.setAttribute("data-markdown-code-pending", "");
        findElement(view.container, "[data-timeline-root]").append(pending);
      });
      await expectReady(view.container);
    },
  );

  it("does not wait for code below the first viewport", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "visible paragraph" };
    state.status = "cached";
    state.codePending = true;
    state.codeOffscreen = true;
    await using view = await renderPanel("sidebar");
    await finishLayout(view.container);
    await expectReady(view.container);
    const viewport = findElement(
      view.container,
      "[data-assistant-citation-viewport]",
    ).getBoundingClientRect();
    const code = findElement(
      view.container,
      "[data-markdown-code-pending]",
    ).getBoundingClientRect();
    expect(code.height).toBeGreaterThan(0);
    expect(code.top).toBeGreaterThan(viewport.bottom);
    expect(view.container.textContent).toContain("visible paragraph");
  });

  it("waits for a populated list to commit its first row after onLoad", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "first row" };
    state.status = "cached";
    await using view = await renderPanel("sidebar");
    const content = findElement(view.container, '[data-testid="list-content"]');
    const row = findElement(content, "[data-timeline-root]");
    await act(() => row.remove());
    await finishLayout(view.container);
    expect(isReady(view.container)).toBe(false);
    await act(() => {
      content.append(row);
    });
    await expectReady(view.container);
  });

  it("does not treat an empty cached snapshot as a finished first load", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "" };
    state.status = "cached";
    await using view = await renderPanel("sidebar");
    await finishLayout(view.container);
    expect(isReady(view.container)).toBe(false);
    state.status = "live";
    await view.update();
    await expectReady(view.container);
    expect(view.container.textContent).toContain("Send a message to start the conversation.");
  });

  it.each(["overlay", "sidebar"] as const)(
    "keeps a ready %s pane visible during streaming and resets for a new child",
    async (mode) => {
      using fixture = setup();
      const { state, renderPanel, finishLayout } = fixture;
      state.projection = { text: "first response" };
      state.status = "cached";
      await using view = await renderPanel(mode);
      await finishLayout(view.container);
      await expectReady(view.container);
      state.projection = { text: "streamed response" };
      await view.update();
      await expectReady(view.container);
      expect(view.container.textContent).toContain("streamed response");
      await view.update({ threadRef: threadRef("child-2") });
      expect(isReady(view.container)).toBe(false);
      await finishLayout(view.container);
      await expectReady(view.container);
    },
  );

  it("disconnects the old content observer when switching children during the first load", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "first response" };
    state.status = "cached";
    state.listHidden = true;
    await using view = await renderPanel("sidebar");
    const oldContent = findElement(view.container, '[data-testid="list-content"]');
    await finishLayout(view.container);
    await view.update({ threadRef: threadRef("child-2") });
    await finishLayout(view.container);
    await act(() => {
      oldContent.style.opacity = "1";
    });
    expect(isReady(view.container)).toBe(false);
    await act(() => {
      findElement(view.container, '[data-testid="list-content"]').style.opacity = "1";
    });
    await expectReady(view.container);
  });

  it("reveals after pending code and its content resize have settled", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "response with code" };
    state.status = "cached";
    state.codePending = true;
    await using view = await renderPanel("sidebar");
    await finishLayout(view.container);
    expect(isReady(view.container)).toBe(false);
    await act(() => {
      findElement(view.container, "[data-markdown-code-pending]").remove();
      findElement(view.container, "[data-timeline-root]").style.minHeight = "1400px";
      findElement(view.container, '[data-testid="list-content"]').scrollTop = 100;
    });
    await expectReady(view.container);
  });

  it("resumes readiness when a hidden viewport receives its initial size", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "response" };
    state.status = "cached";
    await using view = await renderPanel("sidebar");
    const viewport = findElement(
      view.container,
      "[data-assistant-citation-viewport]",
    ).parentElement!;
    viewport.style.display = "none";
    await finishLayout(view.container);
    expect(isReady(view.container)).toBe(false);
    await act(() => {
      viewport.style.display = "";
    });
    await expectReady(view.container);
  });

  it("does not report readiness after unmounting a panel with pending content", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "child response" };
    state.status = "cached";
    state.codePending = true;
    const onReadyChange = vi.fn();
    await using view = await renderPanel("sidebar", { onReadyChange });
    await finishLayout(view.container);
    const pending = findElement(view.container, "[data-markdown-code-pending]");
    await view.unmount();
    await act(() => pending.remove());
    expect(onReadyChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("keeps the overlay mounted until its exit animation completes", async () => {
    using fixture = setup();
    const { state, renderPanel, finishLayout } = fixture;
    state.projection = { text: "child response" };
    state.status = "cached";
    const onClosed = vi.fn();
    await using view = await renderPanel("overlay", { onClosed });
    await finishLayout(view.container);
    await view.update({ closing: true });
    expect(isReady(view.container)).toBe(false);
    expect(onClosed).not.toHaveBeenCalled();
    const event = new AnimationEvent("animationend", {
      bubbles: true,
      animationName: "subagent-conversation-exit",
    });
    await act(() => {
      findElement(view.container, "[data-subagent-overlay-content]").dispatchEvent(event);
    });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("makes a load failure ready so the sidebar can show the error and back action", async () => {
    using fixture = setup();
    const { state, renderPanel } = fixture;
    const onReadyChange = vi.fn();
    const onBack = vi.fn();
    await using view = await renderPanel("sidebar", { onReadyChange, onBack });
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    state.error = Option.some(new ThreadSyncError({ detail: "Could not load this conversation." }));
    await view.update();
    expect(onReadyChange).toHaveBeenLastCalledWith(true);
    await expectReady(view.container);
    expect(findElement(view.container, '[role="status"]').textContent).toContain(
      "Could not load this conversation.",
    );
    await view.getByRole("button", { name: "Back to agents" }).click();
    expect(onBack).toHaveBeenCalledOnce();
  });
});

function parentProjection(): OrchestrationV2ThreadProjection {
  return {
    ...v2Projection,
    thread: { ...v2Projection.thread, id: threadRef("parent").threadId },
    subagents: [
      {
        id: NodeId.make("child-task"),
        threadId: threadRef("parent").threadId,
        runId: null,
        parentNodeId: NodeId.make("parent-root"),
        origin: "provider_native",
        createdBy: "agent",
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: v2Projection.thread.providerInstanceId,
        providerThreadId: null,
        childThreadId: threadRef("child-1").threadId,
        nativeTaskRef: null,
        prompt: "Review",
        title: "Review child",
        model: null,
        status: "running",
        result: null,
        startedAt: nativeStartedAt,
        completedAt: null,
        updatedAt: nativeStartedAt,
      },
    ],
  };
}

function prepareChild({ state }: ReturnType<typeof setup>) {
  const parent = makeThreadFixture({
    id: threadRef("parent").threadId,
    environmentId,
    title: "Parent",
  });
  const child = makeThreadFixture({
    id: threadRef("child-1").threadId,
    environmentId,
    title: "Review child",
    lineage: {
      rootThreadId: parent.id,
      parentThreadId: parent.id,
      relationshipToParent: "subagent",
    },
  });
  state.shells = [parent, child];
  state.parentProjection = parentProjection();
  state.projection = nativeProjection([rootTurn({ status: "pending", startedAt: null })]);
  state.status = "live";
  return parent;
}

async function renderOverlayEntry(fixture: ReturnType<typeof setup>, onNavigate = vi.fn()) {
  const { render } = fixture;
  await using stack = new AsyncDisposableStack();
  const size = { width: 1280, height: 900 };
  const placement = { x: 908, y: 0, right: 12, width: 360, height: 860 } as const;
  const handle = createPopoverHandle();
  useRightPanelStore.getState().setThreadPanelOpen(threadRef("parent"), "inline", true);
  function Entry({ ownerId }: { ownerId: string }) {
    const conversation = useSubagentConversation({
      owner: threadRef(ownerId),
      projection: parentProjection(),
      onNavigate,
    });
    return (
      <SubagentOverlayContext value={conversation.previewActionFor}>
        <ChatCanvasContext
          value={{
            container: size,
            lane: { padding: 48, minChatWidth: 640 },
            layout: resolveChatCanvasLayout({ container: size, preview: null }),
            previewKey: null,
            measureDetailsCard: () => {},
            detailsCardTopInset: 0,
            preferredDetailsCard: placement,
            detailsCardPlacement: placement,
          }}
        >
          <ThreadDetailsPanel
            anchor={{ current: null }}
            handle={handle}
            environmentId={environmentId}
            threadId={threadRef(ownerId).threadId}
            composerDraftTarget={threadRef(ownerId)}
            workspaceMutationId={null}
            offersWorkspaceModes={false}
            projectId={v2Projection.thread.projectId}
            worktreePath={null}
            isServerThread
            openInShortcutEnabled={false}
            activeProjectName={undefined}
            activeProjectScripts={undefined}
            preferredScriptId={null}
            keybindings={[]}
            availableEditors={[]}
            showOpenInPicker={false}
            gitCwd={null}
            isGitRepo={false}
            envLocked={false}
            availableEnvironments={[]}
            onEnvironmentChange={() => {}}
            onEnvModeChange={() => {}}
            envMode="local"
            startFromOrigin={false}
            onStartFromOriginChange={() => {}}
            onComposerFocusRequest={() => {}}
            onRunProjectScript={() => {}}
            onAddProjectScript={vi.fn() as ThreadDetailsPanelProps["onAddProjectScript"]}
            onUpdateProjectScript={vi.fn() as ThreadDetailsPanelProps["onUpdateProjectScript"]}
            onDeleteProjectScript={vi.fn() as ThreadDetailsPanelProps["onDeleteProjectScript"]}
            onOpenThread={conversation.openRelatedThread}
            taskList={null}
            usage={{
              providerInstanceId: null,
              model: null,
              sources: [],
              contextWindow: null,
            }}
          />
        </ChatCanvasContext>
        <SubagentConversationOverlay conversation={conversation} composerElement={null} />
      </SubagentOverlayContext>
    );
  }
  const screen = stack.use(
    await render(<Entry ownerId="parent" />, { container: sizedContainer() }),
  );
  const { container } = screen;
  const update = (ownerId = "parent") => screen.rerender(<Entry ownerId={ownerId} />);
  const open = async () => {
    const menu = vi
      .spyOn(ensureLocalApi().contextMenu, "show")
      .mockImplementation(
        async (items) =>
          items.find((item) => item.label === "Open in floating preview")?.id ?? null,
      );
    try {
      await act(() => {
        const row = [
          ...container.querySelectorAll<HTMLButtonElement>(
            "[data-thread-relationships-panel] button",
          ),
        ].find((button) => button.textContent?.includes("Review"));
        if (!row) throw new Error("Missing child lineage entry");
        row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      });
    } finally {
      menu.mockRestore();
    }
  };
  const owned = stack.move();
  return { container, update, open, onNavigate, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

describe("subagent entry integration with the real conversation panel", () => {
  it("opens the floating preview explicitly from the context menu", async () => {
    using fixture = setup();
    const { render } = fixture;
    prepareChild(fixture);
    const onNavigate = vi.fn();
    const openElsewhere = vi.fn();
    const menu = vi
      .spyOn(ensureLocalApi().contextMenu, "show")
      .mockImplementation(
        async (items) =>
          items.find((item) => item.label === "Open in floating preview")?.id ?? null,
      );
    try {
      function Entry() {
        const conversation = useSubagentConversation({
          owner: threadRef("parent"),
          projection: parentProjection(),
          onNavigate,
        });
        const trigger = useSideThreadTrigger();
        const options = { preview: () => conversation.previewChild(threadRef("child-1")) };
        return (
          <>
            <button type="button" {...trigger(openElsewhere, options)}>
              Review child menu
            </button>
            <SubagentConversationOverlay conversation={conversation} composerElement={null} />
          </>
        );
      }
      await using view = await render(<Entry />, { container: sizedContainer() });
      await act(() =>
        findElement(view.container, "button").dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
      );
      expect(view.container.querySelector("[data-subagent-overlay-content]")).not.toBeNull();
      expect(openElsewhere).not.toHaveBeenCalled();
      expect(onNavigate).not.toHaveBeenCalled();
    } finally {
      menu.mockRestore();
    }
  });

  it("opens direct children as a preview, waits for real readiness, and closes after the exit", async () => {
    using fixture = setup();
    const { finishLayout } = fixture;
    prepareChild(fixture);
    await using view = await renderOverlayEntry(fixture);
    await view.open();
    expect(view.onNavigate).not.toHaveBeenCalled();
    expect(isReady(view.container)).toBe(false);
    expect(markdownBody(view.container)).toBe("Read label");
    await finishLayout(view.container);
    await expectReady(view.container);
    await act(() =>
      findElement(view.container, '[aria-label="Close subagent conversation"]').click(),
    );
    expect(isReady(view.container)).toBe(false);
    expect(
      findElement(view.container, "[data-subagent-conversation-panel]").getAttribute(
        "data-subagent-panel-closing",
      ),
    ).toBe("true");
    const event = new AnimationEvent("animationend", {
      bubbles: true,
      animationName: "subagent-conversation-exit",
    });
    await act(() =>
      findElement(view.container, "[data-subagent-overlay-content]").dispatchEvent(event),
    );
    expect(view.container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
  });

  it("maximizes the preview to the exact environment-scoped child route", async () => {
    using fixture = setup();
    const { finishLayout } = fixture;
    prepareChild(fixture);
    await using view = await renderOverlayEntry(fixture);
    await view.open();
    await finishLayout(view.container);
    await act(() =>
      findElement(view.container, '[aria-label="Open subagent conversation"]').click(),
    );
    expect(view.onNavigate).toHaveBeenCalledExactlyOnceWith(threadRef("child-1"));
    expect(view.container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
  });

  it("keeps parent navigation a full route and clears preview state on owner switches", async () => {
    using fixture = setup();
    const { finishLayout } = fixture;
    prepareChild(fixture);
    await using view = await renderOverlayEntry(fixture);
    await view.open();
    await finishLayout(view.container);
    await expectReady(view.container);
    expect(view.container.textContent).toContain("Subagent of");
    expect(view.container.textContent).toContain("Parent");
    await act(() => findElement(view.container, '[aria-label="Open parent thread"]').click());
    expect(view.onNavigate).toHaveBeenLastCalledWith(threadRef("parent"));
    expect(view.container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
    await view.open();
    await view.update("other-parent");
    expect(view.container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
    await view.update("parent");
    expect(view.container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
  });

  it("closes by Escape without navigating away from the parent", async () => {
    using fixture = setup();
    const { finishLayout } = fixture;
    prepareChild(fixture);
    await using view = await renderOverlayEntry(fixture);
    await view.open();
    await finishLayout(view.container);
    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    await act(() => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(
      findElement(view.container, "[data-subagent-conversation-panel]").getAttribute(
        "data-subagent-panel-closing",
      ),
    ).toBe("true");
    expect(view.onNavigate).not.toHaveBeenCalled();
  });

  it("opens an Agents entry in the standard child tab even if the sidebar omitted its shell", async () => {
    using fixture = setup();
    const { state, render } = fixture;
    const parent = prepareChild(fixture);
    state.shells = [parent];
    const ref = threadRef("parent");
    const store = useRightPanelStore.getState();
    useRightPanelStore.setState({ byThreadKey: {} });
    store.open(ref, "agents");
    await using screen = await render(
      <ThreadAgentsPanel
        environmentId={environmentId}
        threadId={parent.id}
        projection={parentProjection()}
        shell={parent}
        onOpenThread={vi.fn()}
      />,
      { container: sizedContainer() },
    );
    const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    await act(() => findElement(screen.container, "button").click());
    const childTab = `thread:${threadRef("child-1").threadId}`;
    expect(panel().activeSurfaceId).toBe(childTab);
    expect(panel().surfaces.map((surface) => surface.id)).toEqual(["agents", childTab]);
    store.activateSurface(ref, "agents");
    await act(() => findElement(screen.container, "button").click());
    expect(panel().activeSurfaceId).toBe(childTab);
    expect(panel().surfaces.map((surface) => surface.id)).toEqual(["agents", childTab]);
  });

  it("keeps the Agents launcher available when returning from a child tab", async () => {
    using fixture = setup();
    const { render } = fixture;
    const parent = prepareChild(fixture);
    const ref = threadRef("parent");
    useRightPanelStore.setState({ byThreadKey: {} });
    function Entry() {
      const panel = useRightPanelStore((store) =>
        selectThreadRightPanelState(store.byThreadKey, ref),
      );
      const active = panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId);
      const noop = () => {};
      return (
        <RightPanelTabs
          mode="inline"
          open
          keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
          getShortcutContext={() => ({
            terminalFocus: false,
            terminalOpen: false,
            previewFocus: false,
            previewOpen: false,
            isWeb: true,
            isDesktop: false,
          })}
          environmentId={environmentId}
          surfaces={panel.surfaces}
          activeSurfaceId={panel.activeSurfaceId}
          pendingSurfaceIds={new Set()}
          previewSessions={{}}
          desktopByTabId={{}}
          terminalLabelsById={new Map()}
          onActivate={(surface) => useRightPanelStore.getState().activateSurface(ref, surface.id)}
          onCloseSurface={(surface) => useRightPanelStore.getState().closeSurface(ref, surface.id)}
          onCloseSelectedSurfaces={noop}
          onCloseOtherSurfaces={noop}
          onCloseSurfacesToRight={noop}
          onCloseAllSurfaces={noop}
          onCopyFilePath={noop}
          onAddBrowser={noop}
          onAddBrowserInProfile={noop}
          onAddTerminal={noop}
          onAddDiff={noop}
          onAddFiles={noop}
          onAddPullRequest={noop}
          onAddPullRequests={noop}
          onAddDevice={noop}
          onAddAgents={() => useRightPanelStore.getState().open(ref, "agents")}
          agentsAvailable
          browserAvailable={false}
          terminalAvailable={false}
          diffAvailable={false}
          filesAvailable={false}
          pullRequestAvailable={false}
          pullRequestsAvailable={false}
          deviceAvailable={false}
        >
          {active?.kind === "agents" ? (
            <ThreadAgentsPanel
              environmentId={environmentId}
              threadId={parent.id}
              projection={parentProjection()}
              shell={parent}
              onOpenThread={noop}
            />
          ) : null}
        </RightPanelTabs>
      );
    }
    await using screen = await render(<Entry />, { container: sizedContainer() });
    const { container } = screen;
    const launch = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("Agents"),
    );
    expect(launch).toBeDefined();
    await act(() => launch!.click());
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).activeSurfaceId,
    ).toBe("agents");
    const roster = findElement(container, "[aria-busy]");
    await act(() => findElement(roster, "button").click());
    const currentPanel = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    expect(currentPanel().activeSurfaceId).toBe("thread:child-1");
    expect(container.querySelector("[data-subagent-conversation-panel]")).toBeNull();
    await act(() => useRightPanelStore.getState().activateSurface(ref, "agents"));
    expect(container.textContent).toContain("Review child");
  });
});
