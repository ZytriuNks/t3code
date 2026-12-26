import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@t3tools/contracts/auth";
import { CommandId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DispatchCommandResult } from "@t3tools/contracts/orchestrationV2";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadDeleteConfirmation } from "./useThreadDeleteConfirmation";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useDiffPanelStore } from "../diffPanelStore";
import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "../previewMiniPlayerStore";
import { useRightPanelStore } from "../rightPanelStore";
import {
  readThreadDetailsExpanded,
  removeThreadDetailsExpanded,
  setThreadDetailsExpanded,
} from "../threadDetailsExpandedStore";

const state = vi.hoisted(() => ({
  serverConfig: { shellThreadFamilies: false, environment: { capabilities: {} } },
  familyLookupFails: false,
  scopes: new Map<string, Set<string>>(),
  threads: [] as {
    environmentId: EnvironmentId;
    id: ThreadId;
    projectId: ProjectId;
    title: string;
    worktreePath: string | null;
    lineage: {
      parentThreadId: ThreadId | null;
      relationshipToParent: "fork" | "subagent" | null;
      rootThreadId: ThreadId;
      sideChat?: boolean;
    };
    session: { status: "ready" | "stopped" } | null;
    runtime?: null;
    latestTurn: null;
  }[],
  archivedThreads: [] as ReturnType<typeof archivedShell>[],
  projects: [] as { environmentId: EnvironmentId; id: ProjectId; workspaceRoot: string }[],
  archivedProjects: [] as { environmentId: EnvironmentId; id: ProjectId; workspaceRoot: string }[],
  familyThreads: [] as {
    id: ThreadId;
    lineage: {
      parentThreadId: ThreadId | null;
      relationshipToParent?: "fork" | "subagent" | null;
      sideChat?: boolean;
    };
  }[],
  worktreeThreadIds: [] as ThreadId[],
  requests: [] as { action: string; environmentId: string; input: { threadId?: string } }[],
  localEffects: [] as string[],
  confirm: vi.fn<(message: string) => Promise<boolean>>(),
  toasts: [] as string[],
  afterRequest: undefined as ((action: string) => void) | undefined,
  onArchivedSnapshotRead: undefined as (() => void) | undefined,
  archivedSnapshotFails: false,
  sessionLookupFails: false,
  dispatchResult: { sequence: 1 } as OrchestrationV2DispatchCommandResult,
}));

vi.mock("../i18n/I18nProvider", async () => {
  const { translate } = await import("../i18n/messages");
  return {
    useI18n: () => ({
      t: (
        key: import("../i18n/messages").MessageKey,
        values?: import("../i18n/messages").MessageValues,
      ) => (key === "thread.lifecycle.deleteTitle" ? translate("en", key, values) : key),
    }),
  };
});
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useMemo: (factory: () => unknown) => factory(),
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    state: { location: { href: "/" }, matches: [] },
    history: { subscribe: () => () => {} },
    navigate: async () => {},
  }),
}));
vi.mock("../state/session", () => ({
  environmentSession: { sessionStateAtom: "session" },
  readEnvironmentScope: (environmentId: string, scope: string) =>
    state.scopes.get(environmentId)?.has(scope) === true,
  readEnvironmentScopeDenied: (environmentId: string, scope: string) =>
    state.scopes.get(environmentId)?.has(scope) !== true,
}));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand:
    (action: string) =>
    async (request: { environmentId: string; input: { threadId?: string } }) => {
      state.requests.push({ action, ...request });
      const scope =
        action === "removeWorktree" ? AuthSourceControlWriteScope : AuthOrchestrationOperateScope;
      if (!state.scopes.get(request.environmentId)?.has(scope)) {
        return AsyncResult.failure(Cause.fail(new Error("Server denied the request")));
      }
      state.afterRequest?.(action);
      return AsyncResult.success(state.dispatchResult);
    },
}));
vi.mock("../state/use-atom-query-runner", () => ({
  useAtomQueryRunner: (family: unknown) => async (environmentId: string) =>
    family === "threadFamily"
      ? state.familyLookupFails
        ? AsyncResult.failure(Cause.fail(new Error("Family lookup failed")))
        : AsyncResult.success({ threads: state.familyThreads })
      : family === "worktreeThreadIds"
        ? AsyncResult.success({ threadIds: state.worktreeThreadIds })
        : family === "archivedShellSnapshot"
          ? (() => {
              state.onArchivedSnapshotRead?.();
              return state.archivedSnapshotFails
                ? AsyncResult.failure(Cause.fail(new Error("Archived snapshot lookup failed")))
                : AsyncResult.success({
                    threads: state.archivedThreads,
                    projects: [...state.projects, ...state.archivedProjects],
                  });
            })()
          : state.sessionLookupFails
            ? AsyncResult.failure(Cause.fail(new Error("Session lookup failed")))
            : AsyncResult.success({
                authenticated: true,
                scopes: [...(state.scopes.get(environmentId) ?? [])],
                auth: { serverUpdateScope: "environment:maintain" },
              }),
}));
vi.mock("../state/orchestration", () => ({
  orchestrationEnvironment: {
    archivedShellSnapshot: "archivedShellSnapshot",
    threadFamily: "threadFamily",
    worktreeThreadIds: "worktreeThreadIds",
  },
}));
vi.mock("../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    environmentServerConfigsAtom: Atom.make(new Map([["secondary", state.serverConfig]])),
  };
});
vi.mock("../state/threads", () => ({
  threadEnvironment: Object.fromEntries(
    [
      "archive",
      "unarchive",
      "delete",
      "settle",
      "unsettle",
      "pin",
      "unpin",
      "reorderPin",
      "snooze",
      "unsnooze",
      "stopSession",
    ].map((action) => [action, action]),
  ),
}));
vi.mock("../state/vcs", () => ({
  vcsEnvironment: { removeWorktree: "removeWorktree", refreshStatus: "refreshStatus" },
}));
vi.mock("../state/entities", () => ({
  readEnvironmentServerConfigLoaded: () => true,
  readThreadShell: (ref: ScopedThreadRef) =>
    state.threads.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    ) ?? null,
  readThreadShells: () => state.threads,
  readEnvironmentThreadRefs: (environmentId: EnvironmentId) =>
    state.threads
      .filter((thread) => thread.environmentId === environmentId)
      .map((thread) => ({ environmentId, threadId: thread.id })),
  readProject: () => ({ workspaceRoot: "/project" }),
  readProjects: () => state.projects,
  readDelegatedUnderParent: () => new Set(),
}));
vi.mock("@dnd-kit/sortable", () => ({ defaultAnimateLayoutChanges: () => true }));
vi.mock("../components/Sidebar.logic", () => ({
  getFallbackThreadIdAfterDelete: () => null,
  pinOrderKeyBetween: () => "a",
}));
vi.mock("../composerDraftStore", () => ({
  useComposerDraftStore: (select: (store: unknown) => unknown) =>
    select({
      clearDraftThread: (ref: ScopedThreadRef) =>
        state.localEffects.push(`clear-draft:${ref.threadId}`),
      clearProjectDraftThreadById: () => state.localEffects.push("clear-project-draft"),
    }),
}));
vi.mock("../terminalUiStateStore", () => ({
  useTerminalUiStateStore: (select: (store: unknown) => unknown) =>
    select({
      clearTerminalUiState: () => state.localEffects.push("clear-terminal-ui"),
    }),
}));
vi.mock("../uiStateStore", () => ({
  useUiStateStore: (select: (store: unknown) => unknown) =>
    select({
      markThreadVisited: () => state.localEffects.push("mark-visited"),
    }),
}));
vi.mock("../lib/archivedThreadsState", () => ({
  refreshArchivedThreadsForEnvironment: () => state.localEffects.push("refresh-archive"),
  readArchivedThreadShell: (ref: ScopedThreadRef) =>
    state.archivedThreads.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    ) ?? null,
  readArchivedThreadShells: (environmentId: EnvironmentId) =>
    state.archivedThreads.filter((thread) => thread.environmentId === environmentId),
  readArchivedProject: () => null,
  readArchivedProjects: (environmentId: EnvironmentId) =>
    state.archivedProjects.filter((project) => project.environmentId === environmentId),
}));
vi.mock("../lib/composerDraftUploads", () => ({
  releaseComposerDraftUploads: (ref: ScopedThreadRef) =>
    state.localEffects.push(`release-uploads:${ref.threadId}`),
}));
vi.mock("../localApi", () => ({
  readLocalApi: () => ({ dialogs: { confirm: state.confirm } }),
}));
vi.mock("../threadRoutes", () => ({
  resolveThreadRouteRef: () => null,
  buildThreadRouteParams: (ref: ScopedThreadRef) => ref,
}));
vi.mock("../components/ui/toast", () => ({
  stackedThreadToast: (toast: unknown) => toast,
  toastManager: {
    add: (toast: { title?: string }) => {
      if (toast.title) state.toasts.push(toast.title);
    },
  },
}));
vi.mock("./useHandleNewThread", () => ({ useNewThreadHandler: () => async () => {} }));
vi.mock("./useSettings", () => ({
  useClientSettings: (select: (settings: unknown) => unknown) =>
    select({
      sidebarThreadSortOrder: "createdAt",
      confirmThreadDelete: true,
      confirmThreadUnpin: true,
    }),
}));

import { useThreadActions } from "./useThreadActions";

function seedThreadPanelState(ref: ScopedThreadRef) {
  useRightPanelStore.getState().show(ref);
  useDiffPanelStore.getState().selectGitScope(ref, "branch");
  usePreviewMiniPlayerStore.getState().open(ref, browserMiniPlayerSource("tab"));
  setThreadDetailsExpanded(ref, "pullRequests", true);
}

function threadPanelStatePresence(ref: ScopedThreadRef) {
  const key = scopedThreadKey(ref);
  return {
    rightPanel: key in useRightPanelStore.getState().byThreadKey,
    diffPanel: key in useDiffPanelStore.getState().byThreadKey,
    miniPlayer: key in usePreviewMiniPlayerStore.getState().byThreadKey,
    threadDetailsExpanded: readThreadDetailsExpanded(ref, "pullRequests"),
  };
}
const panelStateKept = {
  rightPanel: true,
  diffPanel: true,
  miniPlayer: true,
  threadDetailsExpanded: true,
};
const panelStateCleared = {
  rightPanel: false,
  diffPanel: false,
  miniPlayer: false,
  threadDetailsExpanded: false,
};

const primary = EnvironmentId.make("primary");
const secondary = EnvironmentId.make("secondary");
const target = { environmentId: secondary, threadId: ThreadId.make("thread") };
type ThreadActions = ReturnType<typeof useThreadActions>;
const operations = [
  {
    name: "archive",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.archiveThread(ref),
  },
  {
    name: "unarchive",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unarchiveThread(ref),
  },
  {
    name: "settle",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.settleThread(ref),
  },
  {
    name: "unsettle",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unsettleThread(ref),
  },
  {
    name: "snooze",
    run: (actions: ThreadActions, ref: ScopedThreadRef) =>
      actions.snoozeThread(ref, "2099-01-01T00:00:00Z"),
  },
  {
    name: "unsnooze",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unsnoozeThread(ref),
  },
  { name: "pin", run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.pinThread(ref) },
  {
    name: "unpin",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.unpinThread(ref),
  },
  {
    name: "reorderPin",
    run: (actions: ThreadActions, ref: ScopedThreadRef) => actions.reorderPinnedThread(ref, "b"),
  },
] as const;

function archivedShell(
  id: ThreadId,
  worktreePath: string,
  lineage?: {
    parentThreadId: ThreadId | null;
    relationshipToParent: "fork" | "subagent" | null;
    rootThreadId: ThreadId;
    sideChat?: boolean;
  },
) {
  return {
    environmentId: secondary,
    id,
    projectId: ProjectId.make("project"),
    title: "Archived worktree thread",
    worktreePath,
    lineage: lineage ?? { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    session: null,
    runtime: null,
    latestTurn: null,
  };
}

beforeEach(() => {
  state.serverConfig.shellThreadFamilies = false;
  state.familyLookupFails = false;
  state.familyThreads = [];
  state.worktreeThreadIds = [];
  state.scopes = new Map([
    [primary, new Set([AuthOrchestrationOperateScope])],
    [secondary, new Set<string>()],
  ]);
  state.threads = [
    {
      environmentId: secondary,
      id: target.threadId,
      projectId: ProjectId.make("project"),
      title: "Thread",
      worktreePath: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: target.threadId },
      session: null,
      latestTurn: null,
    },
  ];
  state.archivedThreads = [];
  state.projects = [];
  state.archivedProjects = [];
  state.requests = [];
  state.localEffects = [];
  state.confirm.mockReset().mockResolvedValue(true);
  state.toasts = [];
  state.afterRequest = undefined;
  state.onArchivedSnapshotRead = undefined;
  state.archivedSnapshotFails = false;
  state.sessionLookupFails = false;
  state.dispatchResult = { sequence: 1 };
  useRightPanelStore.setState(useRightPanelStore.getInitialState(), true);
  useDiffPanelStore.setState(useDiffPanelStore.getInitialState(), true);
  usePreviewMiniPlayerStore.setState(usePreviewMiniPlayerStore.getInitialState(), true);
  removeThreadDetailsExpanded(target);
  removeThreadDetailsExpanded(scopeThreadRef(secondary, ThreadId.make("side-chat")));
});

describe("thread action permissions", () => {
  it("reports real cleanup failure and sends only the selected root command", async () => {
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    using _configs = vi
      .spyOn(appAtomRegistry, "get")
      .mockReturnValue(
        new Map([[secondary, { environment: { capabilities: { threadLifecycleCascade: true } } }]]),
      );
    state.dispatchResult = {
      sequence: 17,
      lifecycle: {
        commandId: CommandId.make("archive"),
        rootThreadId: target.threadId,
        affectedThreadIds: [target.threadId, ThreadId.make("child")],
        cleanup: { pendingCount: 2, failedCount: 1 },
      },
    };
    expect((await useThreadActions().archiveThread(target))._tag).toBe("Success");
    expect(state.requests).toEqual([
      { action: "archive", environmentId: secondary, input: { threadId: target.threadId } },
    ]);
    expect(state.toasts).toContain("thread.lifecycle.archived");
    _configs.mockReturnValue(new Map());
    state.toasts = [];
    await useThreadActions().unarchiveThread(target);
    expect(state.toasts).toContain("thread.lifecycle.saved");
    expect(state.toasts).not.toContain("thread.lifecycle.unarchived");
  });

  it.each(operations)("$name requires the target environment's grant", async ({ run }) => {
    const result = await run(useThreadActions(), target);
    expect(result._tag).toBe("Failure");
    expect(state.requests).toEqual([]);
    expect(state.localEffects).toEqual([]);
  });

  it.each(operations)(
    "$name works after the target gains only task permission",
    async ({ name, run }) => {
      const actions = useThreadActions();
      state.scopes.get(primary)!.clear();
      state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
      expect((await run(actions, target))._tag).toBe("Success");
      expect(state.requests).toEqual([
        expect.objectContaining({ action: name, environmentId: secondary }),
      ]);
    },
  );

  it("names an archived thread in its delete confirmation and preserves it on cancel", async () => {
    state.threads = [];
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    state.confirm.mockResolvedValue(false);
    await useThreadActions().confirmAndDeleteThread(target, "Archived release notes");
    expect(state.confirm).toHaveBeenCalledWith(
      expect.stringContaining('Delete thread "Archived release notes"?'),
      { variant: "destructive" },
    );
    expect(state.requests).toEqual([]);
  });

  it("deletes an archived thread only with its own environment's grant", async () => {
    state.serverConfig.shellThreadFamilies = true;
    state.familyThreads = [
      {
        id: ThreadId.make("side-chat"),
        lineage: { parentThreadId: target.threadId, sideChat: true },
      },
      { id: ThreadId.make("fork"), lineage: { parentThreadId: target.threadId } },
      {
        id: ThreadId.make("other-side-chat"),
        lineage: { parentThreadId: ThreadId.make("other-parent"), sideChat: true },
      },
    ];
    state.threads = [];
    const sideChatRef = scopeThreadRef(secondary, ThreadId.make("side-chat"));
    seedThreadPanelState(target);
    setThreadDetailsExpanded(sideChatRef, "pullRequests", true);
    const actions = useThreadActions();
    await actions.deleteThread(target);
    expect(state.requests).toEqual([]);
    expect(threadPanelStatePresence(target)).toEqual(panelStateKept);
    expect(readThreadDetailsExpanded(sideChatRef, "pullRequests")).toBe(true);
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    expect((await actions.deleteThread(target))._tag).toBe("Success");
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "delete", environmentId: secondary }),
    ]);
    expect(threadPanelStatePresence(target)).toEqual(panelStateCleared);
    expect(readThreadDetailsExpanded(sideChatRef, "pullRequests")).toBe(false);
    expect(state.localEffects).toEqual([
      "release-uploads:thread",
      "clear-draft:thread",
      "release-uploads:side-chat",
      "clear-draft:side-chat",
      "refresh-archive",
      "clear-terminal-ui",
    ]);
    expect(state.localEffects).not.toContain("clear-draft:fork");
    expect(state.localEffects).not.toContain("clear-draft:other-side-chat");

    // The family read only finds drafts to clear; it never blocks the delete.
    state.familyLookupFails = true;
    state.requests = [];
    state.localEffects = [];
    expect((await actions.deleteThread(target))._tag).toBe("Success");
    expect(state.requests).toEqual([
      expect.objectContaining({ action: "delete", environmentId: secondary }),
    ]);
    expect(state.localEffects).toContain("clear-draft:thread");
  });

  it.each([{ reason: "without source-control permission", sessionLookupFails: false }])(
    "deletes a worktree thread and keeps its worktree $reason",
    async ({ sessionLookupFails }) => {
      state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
      state.threads[0]!.worktreePath = "/worktrees/thread";
      state.sessionLookupFails = sessionLookupFails;
      seedThreadPanelState(target);
      expect((await useThreadActions().deleteThread(target))._tag).toBe("Success");
      expect(state.confirm).not.toHaveBeenCalled();
      expect(state.requests.map((request) => request.action)).toEqual(["stopSession", "delete"]);
      expect(state.localEffects).toContain("clear-terminal-ui");
      expect(threadPanelStatePresence(target)).toEqual(panelStateCleared);
    },
  );

  function seedWorktreeThread(
    children: ReadonlyArray<{
      id: ThreadId;
      parentId?: ThreadId;
      relationship: "fork" | "subagent";
      sideChat?: boolean;
    }> = [],
  ) {
    state.scopes
      .get(secondary)!
      .add(AuthOrchestrationOperateScope)
      .add(AuthSourceControlWriteScope);
    state.threads[0]!.worktreePath = "/worktrees/thread";
    for (const child of children) {
      state.threads.push({
        ...state.threads[0]!,
        id: child.id,
        lineage: {
          parentThreadId: child.parentId ?? target.threadId,
          relationshipToParent: child.relationship,
          rootThreadId: target.threadId,
          ...(child.sideChat ? { sideChat: true } : {}),
        },
      });
    }
  }

  async function expectWorktreeDelete(
    expected: "removed" | "kept",
    source: "live" | "archived" = "live",
  ) {
    state.confirm.mockClear();
    state.requests = [];
    expect((await useThreadActions().deleteThread(target))._tag).toBe("Success");
    expect(state.confirm).toHaveBeenCalledTimes(expected === "removed" ? 1 : 0);
    expect(state.requests.map((request) => request.action)).toEqual([
      ...(source === "live" ? ["stopSession"] : []),
      "delete",
      ...(expected === "removed" ? ["removeWorktree", "refreshStatus"] : []),
    ]);
  }

  it("offers to delete the worktree that only its side chats and subagents share", async () => {
    const sideChatId = ThreadId.make("side-chat");
    const subagentId = ThreadId.make("subagent");
    seedWorktreeThread([
      { id: sideChatId, relationship: "fork", sideChat: true },
      { id: subagentId, relationship: "subagent" },
      { id: ThreadId.make("nested-subagent"), parentId: subagentId, relationship: "subagent" },
      {
        id: ThreadId.make("nested-side-chat"),
        parentId: subagentId,
        relationship: "fork",
        sideChat: true,
      },
    ]);
    const sideChatRef = scopeThreadRef(secondary, sideChatId);
    setThreadDetailsExpanded(sideChatRef, "issues", true);
    await expectWorktreeDelete("removed");
    expect(readThreadDetailsExpanded(sideChatRef, "issues")).toBe(false);
  });

  it("offers to delete the worktree when idle subagents are omitted from the shell, and keeps it if family lookup fails", async () => {
    state.serverConfig.shellThreadFamilies = true;
    seedWorktreeThread();
    const subagentId = ThreadId.make("idle-subagent");
    const nestedId = ThreadId.make("idle-nested-subagent");
    state.worktreeThreadIds = [target.threadId, subagentId, nestedId];
    state.familyThreads = [
      {
        id: subagentId,
        lineage: { parentThreadId: target.threadId, relationshipToParent: "subagent" },
      },
      {
        id: nestedId,
        lineage: { parentThreadId: subagentId, relationshipToParent: "subagent" },
      },
    ];
    await expectWorktreeDelete("removed");

    state.familyLookupFails = true;
    await expectWorktreeDelete("kept");
  });

  it("keeps the worktree when a regular fork child shares it", async () => {
    seedWorktreeThread([{ id: ThreadId.make("fork"), relationship: "fork" }]);
    await expectWorktreeDelete("kept");
  });

  it("offers to delete an exclusive worktree when deleting an archived thread", async () => {
    state.threads = [];
    state.scopes
      .get(secondary)!
      .add(AuthOrchestrationOperateScope)
      .add(AuthSourceControlWriteScope);
    state.archivedThreads = [archivedShell(target.threadId, "/worktrees/archived-thread")];

    expect(
      (await useThreadActions().confirmAndDeleteThread(target, "Archived worktree thread"))._tag,
    ).toBe("Success");
    expect(state.confirm).toHaveBeenCalledTimes(2);
    expect(state.confirm).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("Delete the worktree too?"),
      { variant: "destructive" },
    );
    expect(state.requests.map((request) => request.action)).toEqual([
      "delete",
      "removeWorktree",
      "refreshStatus",
    ]);
  });

  it("keeps an archived thread's worktree when another thread or project uses it", async () => {
    state.scopes
      .get(secondary)!
      .add(AuthOrchestrationOperateScope)
      .add(AuthSourceControlWriteScope);
    const archivedTarget = archivedShell(target.threadId, "/worktrees/archived-shared");

    // Another archived thread inside the worktree keeps it.
    state.threads = [];
    state.archivedThreads = [
      archivedTarget,
      archivedShell(ThreadId.make("other-archived"), "/worktrees/archived-shared/nested"),
    ];
    await expectWorktreeDelete("kept", "archived");

    // A project rooted inside the worktree keeps it.
    state.archivedThreads = [archivedTarget];
    const nestedProject = {
      environmentId: secondary,
      id: ProjectId.make("nested-project"),
      workspaceRoot: "/worktrees/archived-shared/subproject",
    };
    state.projects = [nestedProject];
    await expectWorktreeDelete("kept", "archived");

    // Without shellThreadFamilies, a failed fresh archived snapshot lookup keeps the worktree.
    state.projects = [];
    state.archivedSnapshotFails = true;
    await expectWorktreeDelete("kept", "archived");
    state.archivedSnapshotFails = false;

    // Without shellThreadFamilies, a thread unarchived while the post-delete archived snapshot
    // is in flight still keeps the worktree.
    state.requests = [];
    let archiveReads = 0;
    state.onArchivedSnapshotRead = () => {
      archiveReads += 1;
      if (archiveReads === 2) {
        state.threads = [
          archivedShell(ThreadId.make("unarchived-occupant"), "/worktrees/archived-shared"),
        ];
      }
    };
    expect((await useThreadActions().deleteThread(target))._tag).toBe("Success");
    expect(state.confirm).toHaveBeenCalledOnce();
    expect(state.requests.map((request) => request.action)).toEqual(["delete"]);
    state.onArchivedSnapshotRead = undefined;
    state.threads = [];

    // With shellThreadFamilies, an archived side chat cascades so the worktree can be deleted,
    // while another occupant from the server keeps it.
    state.serverConfig.shellThreadFamilies = true;
    const archivedSideChatId = ThreadId.make("archived-side-chat");
    state.archivedThreads = [
      archivedTarget,
      archivedShell(archivedSideChatId, "/worktrees/archived-shared", {
        parentThreadId: target.threadId,
        relationshipToParent: "fork",
        rootThreadId: target.threadId,
        sideChat: true,
      }),
    ];
    state.worktreeThreadIds = [target.threadId, archivedSideChatId];
    await expectWorktreeDelete("removed", "archived");

    state.worktreeThreadIds = [target.threadId, ThreadId.make("other-occupant")];
    await expectWorktreeDelete("kept", "archived");

    // With shellThreadFamilies, a project that only exists in the archived snapshot keeps it.
    state.worktreeThreadIds = [target.threadId, archivedSideChatId];
    state.archivedProjects = [nestedProject];
    await expectWorktreeDelete("kept", "archived");
  });
});

it.each([
  { capability: undefined, metadata: false },
  { capability: undefined, metadata: true },
  { capability: true, metadata: false },
  { capability: true, metadata: true },
])(
  "keeps delete confirmation and feedback honest for $capability / metadata $metadata",
  async ({ capability, metadata }) => {
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    using _configs = vi
      .spyOn(appAtomRegistry, "get")
      .mockReturnValue(
        new Map([
          [secondary, { environment: { capabilities: { threadLifecycleCascade: capability } } }],
        ]),
      );
    if (metadata)
      state.dispatchResult = {
        sequence: 18,
        lifecycle: {
          commandId: CommandId.make("delete"),
          rootThreadId: target.threadId,
          affectedThreadIds: [target.threadId, ThreadId.make("child")],
          cleanup: { pendingCount: 0, failedCount: 1 },
        },
      };
    const result = await useThreadActions().confirmAndDeleteThread(target);
    expect(result._tag).toBe("Success");
    expect(state.confirm.mock.calls[0]![0]).toContain(
      capability === true
        ? "thread.lifecycle.deleteConfirm"
        : "thread.lifecycle.deleteConfirmLegacy",
    );
    expect(state.requests).toEqual([
      { action: "stopSession", environmentId: secondary, input: { threadId: target.threadId } },
      { action: "delete", environmentId: secondary, input: { threadId: target.threadId } },
    ]);
    expect(state.toasts.includes("thread.lifecycle.deleted")).toBe(capability === true && metadata);
  },
);

it("cancels confirmed delete without sending a lifecycle command", async () => {
  state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
  state.confirm.mockResolvedValue(false);
  await useThreadActions().confirmAndDeleteThread(target);
  expect(state.requests).toEqual([]);
  expect(state.toasts).toEqual([]);
});

it.each([
  { capability: undefined, metadata: false },
  { capability: undefined, metadata: true },
  { capability: true, metadata: false },
  { capability: true, metadata: true },
])(
  "confirms a bulk selection once and reports each root result for $capability / metadata $metadata",
  async ({ capability, metadata }) => {
    const { deleteSelectedThreadEntries } = await vi.importActual<
      typeof import("../components/Sidebar.logic")
    >("../components/Sidebar.logic");
    state.scopes.get(secondary)!.add(AuthOrchestrationOperateScope);
    state.threads.push({ ...state.threads[0]!, environmentId: primary });
    const targets = [target, { ...target, environmentId: primary }];
    using _configs = vi
      .spyOn(appAtomRegistry, "get")
      .mockReturnValue(
        new Map(
          targets.map(({ environmentId }) => [
            environmentId,
            { environment: { capabilities: { threadLifecycleCascade: capability } } },
          ]),
        ),
      );
    const confirmed = await useThreadDeleteConfirmation()(targets);
    expect(confirmed).toMatchObject({ _tag: "Success", value: true });
    const actions = useThreadActions();
    const result = await deleteSelectedThreadEntries({
      entries: targets.map((threadRef) => ({ threadRef, threadKey: scopedThreadKey(threadRef) })),
      delete: ({ threadRef }, deletedThreadKeys) => {
        state.dispatchResult = metadata
          ? {
              sequence: 20,
              lifecycle: {
                commandId: CommandId.make(`delete:${threadRef.environmentId}`),
                rootThreadId: threadRef.threadId,
                affectedThreadIds: [threadRef.threadId, ThreadId.make("child")],
                cleanup: { pendingCount: 0, failedCount: 1 },
              },
            }
          : { sequence: 20 };
        return actions.deleteThread(threadRef, { deletedThreadKeys });
      },
    });
    expect(result.firstFailure).toBeNull();
    expect([...result.deletedThreadKeys]).toEqual(targets.map(scopedThreadKey));
    expect(state.confirm).toHaveBeenCalledOnce();
    expect(state.confirm.mock.calls[0]![0].split("\n")[1]).toBe(
      capability === true
        ? "thread.lifecycle.deleteConfirmMany"
        : "thread.lifecycle.deleteConfirmManyLegacy",
    );
    expect(state.requests.filter(({ action }) => action === "delete")).toEqual(
      targets.map(({ environmentId, threadId }) => ({
        action: "delete",
        environmentId,
        input: { threadId },
      })),
    );
    expect(state.requests.every(({ input }) => input.threadId === target.threadId)).toBe(true);
    expect(state.toasts.filter((title) => title === "thread.lifecycle.deleted")).toHaveLength(
      capability === true && metadata ? 2 : 0,
    );
  },
);
