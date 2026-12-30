import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as EventSink from "./EventSink.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { makeMcpTestBaseLayer } from "../../testkit/McpToolkitSupport.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make(driver);
const modelSelection = { instanceId, model: "test-model" };
const layer = makeMcpTestBaseLayer({
  name: "fork-lifecycle",
  adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([
    ProviderAdapter.ProviderAdapter.of({
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: () => Effect.die("Provider execution is disabled in this fixture"),
    }),
  ]),
  runEffectWorker: false,
});
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as FileSystem from "effect/FileSystem";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
it.effect("lifecycle restored thread rejects new queues until its archive cleanup drains", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const threadId = ThreadId.make("task6:restore-run");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("task6:create"),
      threadId,
      projectId: ProjectId.make("task6:project"),
      title: "restore",
      modelSelection: modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    for (const type of ["thread.archive", "thread.unarchive"] as const)
      yield* orchestrator.dispatch({ type, commandId: CommandId.make(`task6:${type}`), threadId });
    const blocked = yield* orchestrator
      .dispatch({ type: "queue.resume", commandId: CommandId.make("task6:blocked"), threadId })
      .pipe(Effect.result);
    assert.equal(blocked._tag, "Failure");
    assert.isNull((yield* orchestrator.getThreadShell(threadId))?.archivedAt);
    const send = {
      type: "message.dispatch" as const,
      threadId,
      messageId: MessageId.make("task6:message"),
      text: "Resume after cleanup",
      attachments: [],
      modelSelection: modelSelection,
      dispatchMode: { type: "start_immediately" as const },
      createdBy: "user" as const,
      creationSource: "web" as const,
    };
    assert.equal(
      (yield* orchestrator
        .dispatch({ ...send, commandId: CommandId.make("task6:blocked-message") })
        .pipe(Effect.result))._tag,
      "Failure",
    );
    assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 0);
    assert.equal(yield* worker.drain(), 3);
    yield* orchestrator.dispatch({
      type: "queue.resume",
      commandId: CommandId.make("task6:released"),
      threadId,
    });
    yield* orchestrator.dispatch({ ...send, commandId: CommandId.make("task6:released-message") });
    assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a surviving fork can continue and re-fork visible history, but cannot revive a deleted source",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const source = ThreadId.make("task6:fork-source");
      const target = ThreadId.make("task6:fork-survivor");
      const runId = RunId.make("task6:historical-run");
      const providerThreadId = ProviderThreadId.make("task6:source-provider-thread");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("task6:fork-create"),
        threadId: source,
        projectId: ProjectId.make("task6:fork-project"),
        title: "source",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* sink.write({
        events: [
          {
            id: EventId.make("task6:source-provider-thread"),
            type: "provider-thread.updated",
            threadId: source,
            occurredAt: now,
            payload: {
              id: providerThreadId,
              driver,
              providerInstanceId: instanceId,
              providerSessionId: null,
              appThreadId: source,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: 1,
              lastRunOrdinal: 1,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            },
          },
          {
            id: EventId.make("task6:historical-run"),
            type: "run.created",
            threadId: source,
            runId,
            occurredAt: now,
            payload: {
              id: runId,
              threadId: source,
              ordinal: 1,
              providerInstanceId: instanceId,
              modelSelection,
              providerThreadId,
              userMessageId: MessageId.make("task6:history"),
              rootNodeId: null,
              activeAttemptId: null,
              status: "completed",
              requestedAt: now,
              startedAt: now,
              completedAt: now,
              checkpointId: null,
              contextHandoffId: null,
            },
          },
          {
            id: EventId.make("task6:historical-item"),
            type: "turn-item.updated",
            threadId: source,
            runId,
            occurredAt: now,
            payload: {
              id: TurnItemId.make("task6:history"),
              threadId: source,
              runId,
              nodeId: null,
              providerThreadId,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "completed",
              title: null,
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "user_message",
              createdBy: "user",
              creationSource: "web",
              inputIntent: "turn_start",
              messageId: MessageId.make("task6:history"),
              text: "TASK6_SURVIVING_HISTORY",
              attachments: [],
            },
          },
        ],
      });
      const fork = {
        type: "thread.fork" as const,
        sourceThreadId: source,
        targetThreadId: target,
        sourcePoint: { type: "run" as const, runId },
        createdBy: "user" as const,
        creationSource: "web" as const,
      };
      yield* orchestrator.dispatch({
        ...fork,
        commandId: CommandId.make("task6:fork-before-delete"),
      });
      yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("task6:delete-fork-source"),
        threadId: source,
      });
      const lateTarget = ThreadId.make("task6:late-fork");
      const sideChat = yield* orchestrator
        .dispatch({
          ...fork,
          sideChat: true,
          commandId: CommandId.make("task6:side-chat-after-delete"),
          targetThreadId: lateTarget,
        })
        .pipe(Effect.flip);
      assert.include(String("cause" in sideChat && sideChat.cause), "was deleted");
      assert.isNull(yield* orchestrator.getThreadShell(lateTarget));
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("task6:continue-survivor"),
        threadId: target,
        messageId: MessageId.make("task6:continue-survivor"),
        text: "Continue history",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const projection = yield* orchestrator.getThreadProjection(target);
      const handoff = projection.contextHandoffs[0]!;
      assert.include(
        `${handoff.summaryText}\n${handoff.history?.messages.map((message) => message.text).join("\n")}`,
        "TASK6_SURVIVING_HISTORY",
      );
      assert.isNull(projection.thread.deletedAt);

      const visibleTarget = ThreadId.make("task6:fork-of-visible-run");
      yield* orchestrator.dispatch({
        ...fork,
        commandId: CommandId.make("task6:fork-visible"),
        targetThreadId: visibleTarget,
      });
      assert.deepInclude(
        (yield* orchestrator.getThreadProjection(visibleTarget)).thread.forkedFrom,
        {
          type: "run",
          threadId: source,
          runId,
        },
      );
      for (const threadId of [target, visibleTarget]) {
        yield* orchestrator.dispatch({
          type: "thread.delete",
          commandId: CommandId.make(`task6:delete:${threadId}`),
          threadId,
        });
      }
      // No surviving reader now shows this exact same run.
      const rejected = yield* orchestrator
        .dispatch({
          ...fork,
          commandId: CommandId.make("task6:fork-after-delete"),
          targetThreadId: lateTarget,
        })
        .pipe(Effect.result);
      assert.equal(rejected._tag, "Failure");
      if (rejected._tag === "Failure") {
        assert.include(
          String("cause" in rejected.failure && rejected.failure.cause),
          "was deleted",
        );
      }
      assert.isNull(yield* orchestrator.getThreadShell(lateTarget));
    }).pipe(Effect.provide(layer)),
);
const seedParentWithTerminalTask = (input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly runId: RunId;
  readonly rootNodeId: NodeId;
  readonly taskId: NodeId;
  readonly deliveryState: "pending" | "delivered" | "claimed" | "acknowledged" | "disposed";
  readonly completionWake?: "always" | "settled_only";
  readonly deliveryTaskIds?: ReadonlyArray<NodeId>;
  readonly parentRunStatus?: "running" | "completed" | "rolled_back";
  readonly siblingTasks?: ReadonlyArray<{
    readonly id: NodeId;
    readonly deliveryState: "delivered" | "claimed";
  }>;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const projects = yield* ProjectService.ProjectService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const providerThreadId = ProviderThreadId.make(
      `provider-thread:${String(input.threadId).replace("thread:", "")}`,
    );

    const project = yield* projects.create({
      commandId: CommandId.make(`command:seed-project:${input.threadId}`),
      projectId: input.projectId,
      title: "Delegated completion delivery",
      workspaceRoot: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
        prefix: "lifecycle-recovery-",
      }),
    });
    // 项目服务比用例存活更久；等待共享的 Git 探测退出，再允许回收临时工作区。
    yield* (yield* ProjectEnrichmentService.ProjectEnrichmentService).readRepositoryIdentity(
      project.workspaceRoot,
    );
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`command:seed-create:${input.threadId}`),
      threadId: input.threadId,
      projectId: input.projectId,
      title: "Delegated completion delivery",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });

    yield* eventSink.write({
      commandId: CommandId.make(`command:seed-projection:${input.threadId}`),
      events: [
        {
          id: EventId.make(`event:seed-provider-thread:${input.threadId}`),
          type: "provider-thread.updated",
          threadId: input.threadId,
          driver,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: input.now,
          payload: {
            id: providerThreadId,
            driver,
            providerInstanceId: modelSelection.instanceId,
            providerSessionId: null,
            appThreadId: input.threadId,
            ownerNodeId: input.rootNodeId,
            nativeThreadRef: {
              driver,
              nativeId: `native:${input.threadId}`,
              strength: "strong",
            },
            nativeConversationHeadRef: null,
            status: "active",
            firstRunOrdinal: 1,
            lastRunOrdinal: 1,
            handoffIds: [],
            forkedFrom: null,
            createdAt: input.now,
            updatedAt: input.now,
          },
        },
        {
          id: EventId.make(`event:seed-run:${input.threadId}`),
          type: "run.updated",
          threadId: input.threadId,
          runId: input.runId,
          nodeId: input.rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: input.now,
          payload: {
            id: input.runId,
            threadId: input.threadId,
            ordinal: 1,
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            providerThreadId,
            userMessageId: MessageId.make(`message:seed-user:${input.threadId}`),
            rootNodeId: input.rootNodeId,
            activeAttemptId: null,
            status: input.parentRunStatus ?? "running",
            requestedAt: input.now,
            startedAt: input.now,
            completedAt: (input.parentRunStatus ?? "running") === "running" ? null : input.now,
            checkpointId: null,
            contextHandoffId: null,
            delegatedCompletion: {
              disposition: "open",
              nextGeneration: 2,
              delivery:
                input.deliveryTaskIds === undefined
                  ? null
                  : {
                      generation: 1,
                      messageId: MessageId.make(`message:delegated-delivery:${input.threadId}`),
                      taskIds: input.deliveryTaskIds,
                    },
            },
          },
        },
        ...[
          { id: input.taskId, deliveryState: input.deliveryState },
          ...(input.siblingTasks ?? []),
        ].map((task) => ({
          id: EventId.make(`event:seed-task:${input.threadId}:${task.id}`),
          type: "subagent.updated" as const,
          threadId: input.threadId,
          runId: input.runId,
          nodeId: task.id,
          driver,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: input.now,
          payload: {
            id: task.id,
            threadId: input.threadId,
            runId: input.runId,
            parentNodeId: input.rootNodeId,
            origin: "app_owned" as const,
            createdBy: "agent" as const,
            driver,
            providerInstanceId: modelSelection.instanceId,
            providerThreadId: null,
            childThreadId: null,
            nativeTaskRef: null,
            prompt: "Inspect the delivered ownership edge.",
            title: null,
            model: null,
            completionWake: input.completionWake ?? "settled_only",
            completionDelivery: {
              state: task.deliveryState,
              observedByRunId: task.deliveryState === "acknowledged" ? input.runId : null,
            },
            status: "completed" as const,
            result: "child finished",
            startedAt: input.now,
            completedAt: input.now,
            updatedAt: input.now,
          },
        })),
      ],
    });
  });

const reconcileCommandId = (name: string) => CommandId.make(`command:runtime-reconcile:${name}`);

const runEvent = (input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly ordinal: number;
  readonly status: OrchestrationV2Run["status"];
  readonly now: DateTime.Utc;
  readonly providerThreadId?: ProviderThreadId;
  readonly userMessageId?: MessageId;
  readonly delegatedCompletion?: OrchestrationV2Run["delegatedCompletion"];
}) => ({
  id: EventId.make(`event:${input.runId}:${input.status}`),
  type: "run.updated" as const,
  threadId: input.threadId,
  runId: input.runId,
  providerInstanceId: modelSelection.instanceId,
  occurredAt: input.now,
  payload: {
    id: input.runId,
    threadId: input.threadId,
    ordinal: input.ordinal,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    providerThreadId: input.providerThreadId ?? null,
    userMessageId: input.userMessageId ?? MessageId.make(`message:${input.runId}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: input.status,
    requestedAt: input.now,
    startedAt: input.now,
    completedAt: input.status === "running" ? null : input.now,
    checkpointId: null,
    contextHandoffId: null,
    ...(input.delegatedCompletion === undefined
      ? {}
      : { delegatedCompletion: input.delegatedCompletion }),
  },
});

const seedRestartCancelledChild = (input: {
  readonly parentThreadId: ThreadId;
  readonly projectId: ProjectId;
  readonly parentRunId: RunId;
  readonly rootNodeId: NodeId;
  readonly name: string;
  readonly completionWake: "always" | "settled_only";
  readonly continuationPending: boolean;
  readonly runStatus?: "cancelled" | "completed" | "interrupted";
  readonly lostWork?: OrchestrationV2Run["restartCancelledBackgroundWork"];
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const taskId = NodeId.make(`node:${input.name}`);
    const childThreadId = ThreadId.make(`thread:${input.name}`);
    const childRunId = RunId.make(`run:${input.name}:1`);
    yield* eventSink.write({
      commandId: CommandId.make(`command:seed-child:${input.name}`),
      events: [
        {
          id: EventId.make(`event:${input.name}:thread`),
          type: "thread.created",
          threadId: childThreadId,
          occurredAt: input.now,
          payload: {
            createdBy: "agent",
            creationSource: "server",
            id: childThreadId,
            projectId: input.projectId,
            title: input.name,
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: null,
            lineage: {
              parentThreadId: input.parentThreadId,
              relationshipToParent: "subagent",
              rootThreadId: input.parentThreadId,
            },
            forkedFrom: { type: "node", nodeId: taskId },
            createdAt: input.now,
            updatedAt: input.now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
        },
        {
          id: EventId.make(`event:${input.name}:task`),
          type: "subagent.updated",
          threadId: input.parentThreadId,
          runId: input.parentRunId,
          nodeId: taskId,
          driver,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: input.now,
          payload: {
            id: taskId,
            threadId: input.parentThreadId,
            runId: input.parentRunId,
            parentNodeId: input.rootNodeId,
            origin: "app_owned",
            createdBy: "agent",
            driver,
            providerInstanceId: modelSelection.instanceId,
            providerThreadId: null,
            childThreadId,
            nativeTaskRef: null,
            prompt: `Run ${input.name}.`,
            title: null,
            model: null,
            completionWake: input.completionWake,
            status: "running",
            result: null,
            startedAt: input.now,
            completedAt: null,
            updatedAt: input.now,
          },
        },
      ],
    });
    const childRun = runEvent({
      threadId: childThreadId,
      runId: childRunId,
      ordinal: 1,
      status: input.runStatus ?? "cancelled",
      now: input.now,
    });
    yield* eventSink.writeWithEffects({
      commandId: reconcileCommandId(input.name),
      events: [
        input.lostWork === undefined
          ? childRun
          : {
              ...childRun,
              payload: { ...childRun.payload, restartCancelledBackgroundWork: input.lostWork },
            },
      ],
      effects: input.continuationPending
        ? [
            {
              id: `effect:restart-continuation:${childRunId}`,
              commandId: reconcileCommandId(input.name),
              threadId: childThreadId,
              request: { type: "provider-runtime.continue", sourceRunId: childRunId },
            },
          ]
        : [],
    });
    return { taskId, childThreadId, childRunId };
  });

it.layer(layer)("lifecycle after a delegated task", (it) => {
  it.effect(
    "lifecycle rejects recovered child result wakes after the owner archives and restores",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("lifecycle:result-owner"),
          projectId = ProjectId.make("lifecycle:result-project");
        const runId = RunId.make("lifecycle:result-run"),
          rootNodeId = NodeId.make("lifecycle:result-root");
        yield* seedParentWithTerminalTask({
          threadId,
          projectId,
          runId,
          rootNodeId,
          taskId: NodeId.make("lifecycle:result-seed"),
          deliveryState: "acknowledged",
          now,
        });
        const child = yield* seedRestartCancelledChild({
          parentThreadId: threadId,
          projectId,
          parentRunId: runId,
          rootNodeId,
          name: "lifecycle:old-result",
          completionWake: "always",
          continuationPending: false,
          runStatus: "completed",
          now,
        });
        const active = yield* Effect.flip(
          orchestrator.dispatch({
            type: "thread.archive",
            commandId: CommandId.make("lifecycle:active-archive"),
            threadId,
          }),
        );
        assert.equal(active._tag, "OrchestratorDispatchError");
        const task = (yield* orchestrator.getThreadProjection(threadId)).subagents.find(
          ({ id }) => id === child.taskId,
        )!;
        assert.equal(task.status, "running");
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make("lifecycle:task-completed"),
              type: "subagent.updated",
              threadId,
              runId,
              nodeId: task.id,
              driver,
              providerInstanceId: instanceId,
              occurredAt: now,
              payload: { ...task, status: "completed", completedAt: now, updatedAt: now },
            },
          ],
        });
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("lifecycle:result-archive"),
          threadId,
        });
        yield* orchestrator.dispatch({
          type: "thread.unarchive",
          commandId: CommandId.make("lifecycle:result-restore"),
          threadId,
        });
        // New work waits for the archive's resource cleanup.
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        const before = yield* orchestrator.getThreadProjection(threadId);
        yield* orchestrator.recoverDelegatedTasks;
        yield* orchestrator.recoverDelegatedTasks;
        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(after.runs, before.runs);
        assert.deepEqual(after.messages, before.messages);
        assert.deepEqual(after.subagents, before.subagents);
        assert.deepEqual(after.contextTransfers, before.contextTransfers);
        const childProjection = yield* orchestrator.getThreadProjection(child.childThreadId);
        // The owner's archive and restore cascade to its subagent child.
        assert.equal(childProjection.thread.lifecycleRevision, 2);
        assert.notEqual(
          (yield* orchestrator.resolveLifecycleSource(child.childThreadId)).sourceToken,
          childProjection.runs[0]?.lifecycleSourceToken,
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("lifecycle:result-fresh"),
          threadId,
          messageId: MessageId.make("lifecycle:result-fresh"),
          text: "Fresh work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        const freshParent = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make("lifecycle:result-fresh-running"),
              type: "run.updated",
              threadId,
              occurredAt: now,
              payload: { ...freshParent, status: "running", startedAt: now },
            },
          ],
        });
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make("lifecycle:result-fresh-child"),
          parentThreadId: threadId,
          parentRunId: freshParent.id,
          parentNodeId: freshParent.rootNodeId!,
          task: "Fresh child",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "always",
          createdBy: "agent",
          creationSource: "mcp",
        });
        const freshTask = (yield* orchestrator.getThreadProjection(threadId)).subagents.find(
          (task) => task.runId === freshParent.id,
        )!;
        const freshChild = yield* orchestrator.getThreadProjection(freshTask.childThreadId!);
        const freshSource = yield* orchestrator.resolveLifecycleSource(freshChild.thread.id);
        assert.isFalse(freshSource.isLegacy);
        assert.equal(freshChild.thread.lifecycleRevision, 0);
        assert.equal(freshChild.runs[0]?.lifecycleSourceToken, freshSource.sourceToken);
      }),
  );
});
