import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { ENVIRONMENT_ID as environmentId } from "../../../test/serverConfig";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { page } from "vite-plus/test/browser";
import { ToastProvider } from "../ui/toast";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { ArchivedThreadsPanel } from "./ArchivedThreadsPanel";
import "~/index.css";

const projectId = ProjectId.make("project");
const now = DateTime.makeUnsafe("2026-10-26T00:00:00Z");
function thread(
  id: string,
  relationshipToParent: "fork" | "subagent" | null,
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    projectId,
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make("root"),
      parentThreadId: relationshipToParent ? ThreadId.make("root") : null,
      relationshipToParent,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: now,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

async function setup(initial: readonly OrchestrationV2ThreadShell[], locale = "en") {
  await using stack = new AsyncDisposableStack();
  const { registry } = stack.use(settingsEnvironment());
  // 归档命令在应用 registry 中重新核对权限并刷新查询，视图也必须订阅同一份状态。
  const presentations = environmentPresentations.presentationsAtom;
  const node = appAtomRegistry.ensureNode(presentations);
  const previous = node.value();
  stack.defer(appAtomRegistry.mount(presentations));
  stack.defer(() => node.setInitialValue(previous));
  node.setInitialValue(registry.get(presentations));
  const session = Atom.make(registry.get(environmentSession.sessionStateAtom(environmentId)));
  stack.use(vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session));

  let threads = initial;
  const query = Atom.make(() =>
    AsyncResult.success({
      schemaVersion: 1 as const,
      snapshotSequence: 1,
      projects: [
        {
          id: projectId,
          title: "Project",
          workspaceRoot: "/work/project",
          repositoryIdentity: null,
          defaultModelSelection: null,
          scripts: [],
          createdAt: DateTime.formatIso(now),
          updatedAt: DateTime.formatIso(now),
        },
      ],
      threads,
    }),
  );
  stack.use(
    vi.spyOn(orchestrationEnvironment, "archivedShellSnapshot").mockImplementation((target) => {
      expect(target).toEqual({ environmentId, input: {} });
      return query;
    }),
  );
  const unarchive = stack.use(
    vi.spyOn(threadEnvironment.unarchive, "run").mockImplementation((_registry, target) =>
      Effect.sync(() => {
        threads = threads.filter((row) => row.id !== target.input.threadId);
        return { sequence: 2 };
      }),
    ),
  );
  const remove = stack.use(
    vi.spyOn(threadEnvironment.delete, "run").mockReturnValue(Effect.interrupt),
  );
  const screen = stack.use(
    await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <SettingsScopeProvider search={{}} onChange={() => {}}>
            <ArchivedThreadsPanel />
          </SettingsScopeProvider>
        </ToastProvider>
      </AppAtomRegistryProvider>,
      { locale },
    ),
  );
  const owned = stack.move();
  return {
    screen,
    unarchive,
    remove,
    addFork: () =>
      act(() => {
        threads = [...threads, thread("fork", "fork")];
        appAtomRegistry.refresh(query);
      }),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

it("reports failed cleanup in the selected language when restoring an archived thread", async () => {
  const root = thread("root", null);
  await using fixture = await setup([root], "de");
  fixture.unarchive.mockReturnValueOnce(
    Effect.succeed({
      sequence: 3,
      lifecycle: {
        commandId: CommandId.make("unarchive"),
        rootThreadId: root.id,
        affectedThreadIds: [root.id],
        cleanup: { failedCount: 2, pendingCount: 1 },
      },
    }),
  );
  await fixture.screen.getByRole("button", { name: "root aus dem Archiv holen" }).click();
  await expect.element(page.getByText(/2 fehlgeschlagen/)).toBeVisible();
});

it("counts independent archive rows, retains forks and unarchives only the selected root", async () => {
  const initial = [thread("root", null), thread("child", "subagent"), thread("fork", "fork")];
  await using fixture = await setup(initial);
  const { screen } = fixture;
  await expect.element(screen.getByText("root", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("fork", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("child", { exact: true })).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Unarchive root", exact: true }).elements(),
  ).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Unarchive fork", exact: true }).elements(),
  ).toHaveLength(1);
  await screen.getByRole("button", { name: "Unarchive root", exact: true }).click();
  await expect.element(screen.getByText("root", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText("fork", { exact: true })).toBeVisible();
  expect(fixture.unarchive).toHaveBeenCalledOnce();
  expect(fixture.unarchive.mock.calls[0]![1]).toEqual({
    environmentId,
    input: { threadId: "root" },
  });
  expect(initial).toHaveLength(3);
  expect(fixture.remove).not.toHaveBeenCalled();
});

it("shows the empty state when the archive contains only subagents and restores a fork row", async () => {
  await using fixture = await setup([thread("child", "subagent")]);
  const { screen } = fixture;
  await expect.element(screen.getByText("No archived threads", { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Unarchive / }).elements()).toHaveLength(0);
  await fixture.addFork();
  await expect.element(screen.getByText("fork", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("No archived threads", { exact: true }))
    .not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Unarchive fork", exact: true }).elements(),
  ).toHaveLength(1);
  expect(fixture.unarchive).not.toHaveBeenCalled();
  expect(fixture.remove).not.toHaveBeenCalled();
});
