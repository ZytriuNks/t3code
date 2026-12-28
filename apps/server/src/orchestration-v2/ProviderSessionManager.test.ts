import * as NetAddress from "effect/net/NetAddress";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { ThreadToolOverrides, McpServerProjectOverrides } from "@t3tools/contracts/agentTools";
import {
  EnvironmentId,
  CheckpointId,
  ProviderThreadId,
  EventId,
  ProjectId,
  ThreadId,
  ProviderSessionId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  missingWorkspaceMessage,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ServerSettingsError,
  type ServerSettings as ServerSettingsType,
} from "@t3tools/contracts/settings";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestWatch,
} from "@t3tools/contracts/threadPullRequest";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpServer from "effect/http/HttpServer";
import * as SqlClient from "effect/sql/SqlClient";

import { applyOrchestrationV2ProjectionEvent } from "../../../../packages/client-runtime/src/state/orchestrationV2Projection.ts";
import { ProviderWorkspaceMissingError } from "../provider/Errors.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as McpProviderSession from "@t3tools/provider-core/server/mcpSession";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  codexViewedIdlePolicy,
  CodexProviderCapabilities,
} from "./Adapters/CodexAdapterSupport.ts";
import { normalizeCodexThreadLoadModelSelection } from "./Adapters/CodexAdapter.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as ThreadLifecycleGuard from "./ThreadLifecycleGuard.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import * as EventStore from "./EventStore.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as ProviderThreadLifecycleService from "./ProviderThreadLifecycleService.ts";
import * as RunFinalizationService from "./RunFinalizationService.ts";
import * as CheckpointRollbackService from "./CheckpointRollbackService.ts";
import * as ProviderTurnControlService from "./ProviderTurnControlService.ts";
import * as ProviderTurnStartService from "./ProviderTurnStartService.ts";
import * as RuntimeRequestService from "./RuntimeRequestService.ts";
import * as ThreadTitleRegenerationService from "./ThreadTitleRegenerationService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import * as CheckpointCaptureService from "./CheckpointCaptureService.ts";
import * as CheckpointService from "./CheckpointService.ts";
import * as CommandPolicy from "./CommandPolicy.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderSwitchService from "./ProviderSwitchService.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as ThreadForkService from "./ThreadForkService.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as McpAppModelContext from "../mcpApps/McpAppModelContext.ts";
import * as PreviewAgentActivity from "../preview/PreviewAgentActivity.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import { layerThreadWorktreeRestore } from "../workspace/restoreMissingWorktree.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProjectStore from "./ProjectStore.ts";
import * as AgentPullRequestEnds from "./AgentPullRequestEnds.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as NativeSessionBindings from "./NativeSessionBindings.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { makeRun } from "../../testkit/PersistenceFixtures.ts";
import { layerRealGit, layerWorkerSupport } from "../../testkit/ProviderTurnStartFixtures.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as ThreadOwnership from "./ThreadOwnership.ts";
import * as ThreadLifecycleResources from "./ThreadLifecycleResources.ts";
import * as ProjectionMaintenance from "./ProjectionMaintenance.ts";
import * as ThreadViewers from "./ThreadViewers.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as CommandOutputHub from "./CommandOutputHub.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const layerTestDatabase = SqlitePersistence.layerMemory;
const layerTestStores = Layer.mergeAll(
  EventStore.layer,
  ProjectionStore.layer,
  ProjectionMaintenance.layer,
).pipe(Layer.provideMerge(layerTestDatabase));
const layerTestEventSink = EventSink.layer.pipe(
  Layer.provide(Layer.mergeAll(layerTestStores, layerTestDatabase)),
);
const layerFailingReleaseEventSink = Layer.effect(
  EventSink.EventSinkV2,
  Effect.gen(function* () {
    const delegate = yield* EventSink.EventSinkV2;
    return EventSink.EventSinkV2.of({
      ...delegate,
      write: (input) =>
        input.events.some(
          (event) =>
            event.type === "provider-session.updated" &&
            (event.payload.status === "stopped" || event.payload.status === "error"),
        )
          ? Effect.fail(new EventSink.EventSinkWriteError({ eventCount: input.events.length }))
          : delegate.write(input),
    });
  }),
).pipe(Layer.provide(layerTestEventSink));

interface FlakyReleaseWrites {
  readonly failing: Ref.Ref<"none" | "session" | "session-and-requests">;
  readonly failures: Queue.Queue<void>;
  readonly pauseRequestWrites?: {
    readonly paused: Deferred.Deferred<void>;
    readonly resume: Deferred.Deferred<void>;
  };
}

const layerFlakyReleaseEventSink = (flaky: FlakyReleaseWrites) =>
  Layer.effect(
    EventSink.EventSinkV2,
    Effect.gen(function* () {
      const delegate = yield* EventSink.EventSinkV2;
      return EventSink.EventSinkV2.of({
        ...delegate,
        write: (input) =>
          Effect.gen(function* () {
            const failing = yield* Ref.get(flaky.failing);
            const fails = input.events.some(
              (event) =>
                (failing !== "none" &&
                  event.type === "provider-session.updated" &&
                  (event.payload.status === "stopped" || event.payload.status === "error")) ||
                (failing === "session-and-requests" && event.type === "runtime-request.updated"),
            );
            const pause = flaky.pauseRequestWrites;
            if (
              pause !== undefined &&
              input.events.some((event) => event.type === "runtime-request.updated")
            ) {
              yield* Deferred.succeed(pause.paused, undefined);
              yield* Deferred.await(pause.resume);
            }
            if (!fails) return yield* delegate.write(input);
            yield* Queue.offer(flaky.failures, undefined);
            return yield* Effect.die(new Error("simulated commit failure"));
          }),
      });
    }),
  ).pipe(Layer.provide(layerTestEventSink));

const layerPausingAttachEventSink = (pause: {
  readonly armed: Ref.Ref<boolean>;
  readonly paused: Deferred.Deferred<void>;
  readonly resume?: Deferred.Deferred<void>;
}) =>
  Layer.effect(
    EventSink.EventSinkV2,
    Effect.gen(function* () {
      const delegate = yield* EventSink.EventSinkV2;
      return EventSink.EventSinkV2.of({
        ...delegate,
        write: (input) =>
          Effect.gen(function* () {
            const attach = input.events.some((event) => event.type === "provider-session.attached");
            if (attach && (yield* Ref.getAndSet(pause.armed, false))) {
              yield* Deferred.succeed(pause.paused, undefined);
              if (pause.resume === undefined) return yield* Effect.never;
              yield* Deferred.await(pause.resume);
            }
            return yield* delegate.write(input);
          }),
      });
    }),
  ).pipe(Layer.provide(layerTestEventSink));

const layerReleaseRecordedEventSink = (recorded: Deferred.Deferred<void>) =>
  Layer.effect(
    EventSink.EventSinkV2,
    Effect.gen(function* () {
      const delegate = yield* EventSink.EventSinkV2;
      return EventSink.EventSinkV2.of({
        ...delegate,
        write: (input) =>
          delegate
            .write(input)
            .pipe(
              Effect.tap(() =>
                input.events.some(
                  (event) =>
                    event.type === "provider-session.updated" &&
                    (event.payload.status === "stopped" || event.payload.status === "error"),
                )
                  ? Deferred.succeed(recorded, undefined)
                  : Effect.void,
              ),
            ),
      });
    }),
  ).pipe(Layer.provide(layerTestEventSink));

// Holds the first stopped/error session write before it persists.
const layerPausingReleaseStatusEventSink = (pause: {
  readonly paused: Deferred.Deferred<void>;
  readonly resume: Deferred.Deferred<void>;
}) =>
  Layer.effect(
    EventSink.EventSinkV2,
    Effect.gen(function* () {
      const delegate = yield* EventSink.EventSinkV2;
      return EventSink.EventSinkV2.of({
        ...delegate,
        write: (input) =>
          Effect.gen(function* () {
            const releaseStatus = input.events.some(
              (event) =>
                event.type === "provider-session.updated" &&
                (event.payload.status === "stopped" || event.payload.status === "error"),
            );
            if (releaseStatus && (yield* Deferred.succeed(pause.paused, undefined))) {
              yield* Deferred.await(pause.resume);
            }
            return yield* delegate.write(input);
          }),
      });
    }),
  ).pipe(Layer.provide(layerTestEventSink));

const layerBeforeUnchangedWriteEventSink = (
  before: Ref.Ref<Effect.Effect<void>>,
  // One effect runs before each turn-item write, in order.
  beforeTurnItems: Ref.Ref<ReadonlyArray<Effect.Effect<void>>> | undefined,
) =>
  Layer.effect(
    EventSink.EventSinkV2,
    Effect.gen(function* () {
      const delegate = yield* EventSink.EventSinkV2;
      return EventSink.EventSinkV2.of({
        ...delegate,
        writeIfProviderThreadUnchanged: (input) =>
          Ref.getAndSet(before, Effect.void).pipe(
            Effect.flatten,
            Effect.andThen(delegate.writeIfProviderThreadUnchanged(input)),
          ),
        writeIfTurnItemUnchanged: (input) =>
          (beforeTurnItems === undefined
            ? Effect.void
            : Ref.modify(beforeTurnItems, ([next, ...rest]) => [next ?? Effect.void, rest]).pipe(
                Effect.flatten,
              )
          ).pipe(Effect.andThen(delegate.writeIfTurnItemUnchanged(input))),
      });
    }),
  ).pipe(Layer.provide(layerTestEventSink));

interface ToolCallSweepGate {
  readonly arrivals: Queue.Queue<ThreadId>;
  readonly gate: Deferred.Deferred<void>;
}

// Holds every released-tool-call sweep at its first read so a test can count concurrent sweeps.
const layerGatedToolCallSweepProjectionStore = (sweeps: ToolCallSweepGate) =>
  Layer.effect(
    ProjectionStore.ProjectionStoreV2,
    Effect.gen(function* () {
      const delegate = yield* ProjectionStore.ProjectionStoreV2;
      return ProjectionStore.ProjectionStoreV2.of({
        ...delegate,
        getThreadRecords: (threadId, fields, filter) =>
          filter?.turnItemTypes?.includes("dynamic_tool") === true &&
          !filter.turnItemTypes.includes("subagent")
            ? Queue.offer(sweeps.arrivals, threadId).pipe(
                Effect.andThen(Deferred.await(sweeps.gate)),
                Effect.andThen(delegate.getThreadRecords(threadId, fields, filter)),
              )
            : delegate.getThreadRecords(threadId, fields, filter),
      });
    }),
  ).pipe(Layer.provide(layerTestStores));

const CodexCapabilities: OrchestrationV2ProviderCapabilities = CodexProviderCapabilities;
const ExclusiveCapabilities: OrchestrationV2ProviderCapabilities = {
  ...CodexCapabilities,
  sessions: {
    ...CodexCapabilities.sessions,
    supportsMultipleProviderThreadsPerSession: false,
  },
};

interface TestProviderRuntimeState {
  readonly openCount: number;
  readonly closeCount: number;
  readonly interruptCount: number;
  readonly resumeCount: number;
  readonly runtimeRequestResponses: ReadonlyArray<ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput>;
  readonly unloadedNativeThreadIds: ReadonlyArray<string>;
  readonly respondedRequestIds: ReadonlyArray<string>;
  readonly eventQueues: ReadonlyMap<
    string,
    Queue.Queue<ProviderAdapter.ProviderAdapterEvent, Cause.Done>
  >;
}

const emptyState: TestProviderRuntimeState = {
  openCount: 0,
  closeCount: 0,
  interruptCount: 0,
  resumeCount: 0,
  runtimeRequestResponses: [],
  unloadedNativeThreadIds: [],
  respondedRequestIds: [],
  eventQueues: new Map(),
};

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const CODEX_DRIVER = ProviderDriverKind.make("codex");

const runtimePolicy = {
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: process.cwd(),
} satisfies ProviderAdapter.ProviderAdapterRuntimePolicy;

function makeProviderSession(input: {
  readonly providerSessionId: ProviderSessionId;
  readonly cwd: string;
  readonly now: DateTime.Utc;
  readonly capabilities?: OrchestrationV2ProviderCapabilities;
}): OrchestrationV2ProviderSession {
  return {
    id: input.providerSessionId,
    driver: CODEX_DRIVER,
    providerInstanceId: modelSelection.instanceId,
    status: "ready",
    cwd: input.cwd,
    model: "gpt-5.4",
    capabilities: input.capabilities ?? CodexCapabilities,
    createdAt: input.now,
    updatedAt: input.now,
    lastError: null,
  };
}

function makeThreadCreatedEvent(input: {
  readonly idAllocator: IdAllocator.IdAllocatorV2["Service"];
  readonly threadId: ThreadId;
  readonly now: DateTime.Utc;
  readonly projectId?: ProjectId;
  readonly delegatedBy?: ThreadId;
  readonly toolOverrides?: ThreadToolOverrides;
}) {
  return Effect.gen(function* () {
    const projectId =
      input.projectId ??
      (yield* input.idAllocator.allocate.project({
        fixtureName: "provider-session-manager",
      }));
    const providerThreadId = input.idAllocator.derive.providerThread({
      driver: CODEX_DRIVER,
      nativeThreadId: "native-thread",
    });
    const thread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: "web",
      id: input.threadId,
      projectId,
      title: "Provider session manager",
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: providerThreadId,
      lineage:
        input.delegatedBy === undefined
          ? { parentThreadId: null, relationshipToParent: null, rootThreadId: input.threadId }
          : {
              parentThreadId: input.delegatedBy,
              relationshipToParent: "subagent",
              rootThreadId: input.delegatedBy,
            },
      forkedFrom: null,
      createdAt: input.now,
      updatedAt: input.now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
      ...(input.toolOverrides === undefined ? {} : { toolOverrides: input.toolOverrides }),
    };
    return {
      id: yield* input.idAllocator.allocate.event({ threadId: input.threadId }),
      type: "thread.created" as const,
      threadId: input.threadId,
      occurredAt: input.now,
      payload: thread,
    };
  });
}

function makeProviderThread(input: {
  readonly idAllocator: IdAllocator.IdAllocatorV2["Service"];
  readonly threadId: ThreadId;
  readonly providerSessionId: ProviderSessionId;
  readonly now: DateTime.Utc;
  readonly nativeThreadId?: string;
}): OrchestrationV2ProviderThread {
  const nativeThreadId = input.nativeThreadId ?? "native-thread";
  return {
    id: input.idAllocator.derive.providerThread({
      driver: CODEX_DRIVER,
      nativeThreadId,
    }),
    driver: CODEX_DRIVER,
    providerInstanceId: modelSelection.instanceId,
    providerSessionId: input.providerSessionId,
    appThreadId: input.threadId,
    ownerNodeId: null,
    nativeThreadRef: {
      driver: CODEX_DRIVER,
      nativeId: nativeThreadId,
      strength: "strong",
    },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: null,
    lastRunOrdinal: null,
    handoffIds: [],
    forkedFrom: null,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

function unimplemented(detail: string) {
  return Effect.fail(
    new ProviderAdapter.ProviderAdapterProtocolError({
      driver: CODEX_DRIVER,
      detail,
    }),
  );
}

const makeProviderAdapter = Effect.fnUntraced(function* (
  state: Ref.Ref<TestProviderRuntimeState>,
  options: {
    readonly failEventStream?: boolean;
    readonly normalizeThreadLoadModelSelection?: (selection: ModelSelection) => ModelSelection;
    readonly capabilities?: OrchestrationV2ProviderCapabilities;
    readonly extensionStatuses?: OrchestrationV2ProviderSession["extensionStatuses"];
    readonly startupPhase?: string;
    readonly mcpConfigs?: Ref.Ref<
      ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
    >;
    readonly beforeOpen?: (input: {
      readonly providerSessionId: ProviderSessionId;
      readonly initialProviderItemIdentityVersion?: 2;
    }) => Effect.Effect<void>;
    readonly hasPendingBackgroundWork?: Effect.Effect<boolean>;
    readonly hasPendingBackgroundWorkForThread?: Effect.Effect<boolean>;
    readonly backgroundTasksEndWithProcess?: boolean;
    readonly canResumeAfterRestart?: boolean;
    readonly runtimeIdleTimeoutMs?: number;
    readonly hangSessionScopeClose?: boolean;
    readonly startTurn?: Effect.Effect<void, ProviderAdapter.ProviderAdapterProtocolError>;
    readonly feedbackModes?: Array<string | undefined>;
    readonly prepareCompaction?: ProviderAdapter.ProviderAdapterSessionRuntime["prepareCompaction"];
    readonly interruptTurn?: Effect.Effect<void>;
    readonly beforeUnload?: Effect.Effect<void>;
    readonly confirmsRetirement?: boolean;
    readonly confirmsSessionRetirement?: boolean;
    readonly beforeScopeClose?: (input: {
      readonly providerSessionId: ProviderSessionId;
      readonly generation: number;
    }) => Effect.Effect<void>;
    readonly unloads?: Queue.Queue<string>;
    readonly archive?: Effect.Effect<void, ProviderAdapter.ProviderAdapterProtocolError>;
    readonly spawnBeforeOpen?: boolean;
    readonly scopeCloseReached?: Deferred.Deferred<void>;
    readonly finishScopeClose?: Deferred.Deferred<void>;
    readonly scopeClosed?: Deferred.Deferred<void>;
    readonly scopeCloseGate?: Deferred.Deferred<void>;
    readonly eventStreamsEnded?: Queue.Queue<ProviderSessionId>;
    readonly runtime?: Partial<ProviderAdapter.ProviderAdapterSessionRuntime>;
  } = {},
) {
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  // Register after countClose to wedge teardown before its finalizer, matching a provider stream that never yields.
  // A gate holds only the first scope close; later sessions close normally.
  const hangClose = Effect.addFinalizer(() =>
    (options.scopeCloseReached === undefined
      ? Effect.succeed(true)
      : Deferred.succeed(options.scopeCloseReached, undefined)
    ).pipe(
      Effect.flatMap((first) =>
        options.finishScopeClose !== undefined
          ? Deferred.await(options.finishScopeClose)
          : options.scopeCloseGate === undefined
            ? Effect.never
            : first
              ? Deferred.await(options.scopeCloseGate)
              : Effect.void,
      ),
    ),
  );
  return ProviderAdapter.ProviderAdapter.of({
    instanceId: ProviderInstanceId.make("codex"),
    driver: CODEX_DRIVER,
    viewedIdlePolicy: codexViewedIdlePolicy,
    requiresInstallationWhileRunning: true,
    getCapabilities: () => Effect.succeed(options.capabilities ?? CodexCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (input) =>
      Effect.gen(function* () {
        const closeInput = {
          providerSessionId: input.providerSessionId,
          generation: (yield* Ref.get(state)).openCount + 1,
        };
        const countClose = Effect.addFinalizer(() =>
          (options.beforeScopeClose?.(closeInput) ?? Effect.void).pipe(
            Effect.andThen(
              Ref.update(state, (current) => ({
                ...current,
                closeCount: current.closeCount + 1,
              })),
            ),
            Effect.andThen(
              options.unloads === undefined ? Effect.void : Queue.offer(options.unloads, "close"),
            ),
            Effect.andThen(
              options.scopeClosed === undefined
                ? Effect.void
                : Deferred.succeed(options.scopeClosed, undefined),
            ),
          ),
        );
        if (options.spawnBeforeOpen === true) {
          yield* countClose;
          if (options.hangSessionScopeClose === true) yield* hangClose;
        }
        if (options.mcpConfigs !== undefined && options.spawnBeforeOpen === true) {
          const mcpConfig = yield* mcpSessions.read(input.threadId);
          yield* Ref.update(options.mcpConfigs, (configs) => [...configs, mcpConfig]);
        }
        if (options.beforeOpen !== undefined) {
          yield* options.beforeOpen(input);
        }
        if (options.mcpConfigs !== undefined && options.spawnBeforeOpen !== true) {
          const mcpConfig = yield* mcpSessions.read(input.threadId);
          yield* Ref.update(options.mcpConfigs, (configs) => [...configs, mcpConfig]);
        }
        const now = yield* DateTime.now;
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent, Cause.Done>();
        let session: OrchestrationV2ProviderSession = {
          ...makeProviderSession({
            providerSessionId: input.providerSessionId,
            cwd: input.runtimePolicy.cwd ?? process.cwd(),
            now,
            ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
          }),
          ...(options.extensionStatuses === undefined
            ? {}
            : { extensionStatuses: options.extensionStatuses }),
          ...(options.startupPhase === undefined ? {} : { startupPhase: options.startupPhase }),
        };
        yield* Ref.update(state, (current) => {
          const eventQueues = new Map(current.eventQueues);
          eventQueues.set(String(input.providerSessionId), events);
          return {
            ...current,
            openCount: current.openCount + 1,
            eventQueues,
          };
        });
        if (options.spawnBeforeOpen !== true) {
          yield* countClose;
          if (options.hangSessionScopeClose === true) yield* hangClose;
        }

        const archivedNativeThreadIds = new Set<string | null | undefined>();
        return {
          instanceId: ProviderInstanceId.make("codex"),
          supportsConfirmedThreadRetirement: options.confirmsRetirement ?? true,
          ...(options.confirmsSessionRetirement === true
            ? { supportsConfirmedSessionRetirement: true as const }
            : {}),
          driver: CODEX_DRIVER,
          providerSessionId: input.providerSessionId,
          ...(options.normalizeThreadLoadModelSelection === undefined
            ? {}
            : { normalizeThreadLoadModelSelection: options.normalizeThreadLoadModelSelection }),
          get providerSession() {
            return session;
          },
          events: options.failEventStream
            ? Stream.fail(
                new ProviderAdapter.ProviderAdapterEventStreamError({
                  driver: CODEX_DRIVER,
                  providerSessionId: input.providerSessionId,
                  cause: "process exited",
                }),
              )
            : Stream.fromQueue(events).pipe(
                Stream.tap((event) =>
                  Effect.sync(() => {
                    if (event.type === "provider_session.updated") session = event.providerSession;
                  }),
                ),
                Stream.ensuring(
                  options.eventStreamsEnded === undefined
                    ? Effect.void
                    : Queue.offer(options.eventStreamsEnded, input.providerSessionId),
                ),
              ),
          ...(options.backgroundTasksEndWithProcess === false
            ? {}
            : { backgroundTasksEndWithProcess: true as const }),
          ...(options.canResumeAfterRestart === undefined
            ? {}
            : { canResumeAfterRestart: options.canResumeAfterRestart }),
          ...(options.runtimeIdleTimeoutMs === undefined
            ? {}
            : { idleTimeoutMs: options.runtimeIdleTimeoutMs }),
          ...(options.hasPendingBackgroundWork === undefined
            ? {}
            : { hasPendingBackgroundWork: options.hasPendingBackgroundWork }),
          ...(options.hasPendingBackgroundWorkForThread === undefined
            ? {}
            : {
                hasPendingBackgroundWorkForThread: () => options.hasPendingBackgroundWorkForThread!,
              }),
          ensureThread: () => unimplemented("ensureThread unused in test"),
          resumeThread: (threadInput) =>
            Ref.update(state, (current) => ({
              ...current,
              resumeCount: current.resumeCount + 1,
            })).pipe(
              Effect.tap(() =>
                Effect.sync(() =>
                  archivedNativeThreadIds.delete(
                    threadInput.providerThread.nativeThreadRef?.nativeId,
                  ),
                ),
              ),
              Effect.as(threadInput.providerThread),
            ),
          startTurn: (input) =>
            Effect.sync(() => options.feedbackModes?.push(input.agentFeedback)).pipe(
              Effect.andThen(options.startTurn ?? Effect.void),
            ),
          resumeTurn: (input) =>
            Effect.sync(() => options.feedbackModes?.push(input.agentFeedback)).pipe(
              Effect.andThen(options.startTurn ?? Effect.void),
            ),
          compactThread: (input) =>
            Effect.sync(() => options.feedbackModes?.push(input.agentFeedback)).pipe(
              Effect.andThen(options.startTurn ?? Effect.void),
            ),
          ...(options.prepareCompaction === undefined
            ? {}
            : {
                prepareCompaction: options.prepareCompaction,
                applyPreparedCompaction: () => Effect.succeed(null),
                discardPreparedCompaction: () => Effect.void,
              }),
          steerTurn: () => Effect.void,
          interruptTurn: () =>
            Ref.update(state, (current) => ({
              ...current,
              interruptCount: current.interruptCount + 1,
            })).pipe(Effect.andThen(options.interruptTurn ?? Effect.void)),
          unloadThread: ({ providerThread, archive }) =>
            (options.beforeUnload ?? Effect.void).pipe(
              Effect.andThen(
                Ref.update(state, (current) => ({
                  ...current,
                  unloadedNativeThreadIds: [
                    ...current.unloadedNativeThreadIds,
                    providerThread.nativeThreadRef?.nativeId ?? "",
                  ],
                })),
              ),
              Effect.andThen(
                options.unloads === undefined
                  ? Effect.void
                  : Queue.offer(
                      options.unloads,
                      `${archive === true ? "archive" : "unload"}:${providerThread.nativeThreadRef?.nativeId}`,
                    ),
              ),
              Effect.andThen(archive === true ? (options.archive ?? Effect.void) : Effect.void),
              Effect.tap(() =>
                Effect.sync(() => {
                  if (archive === true) {
                    archivedNativeThreadIds.add(providerThread.nativeThreadRef?.nativeId);
                  }
                }),
              ),
            ),
          isThreadArchived: (providerThread) =>
            archivedNativeThreadIds.has(providerThread.nativeThreadRef?.nativeId),
          ...options.runtime,
          respondToRuntimeRequest: (response) =>
            Ref.update(state, (current) => ({
              ...current,
              runtimeRequestResponses: [...current.runtimeRequestResponses, response],
              respondedRequestIds: [...current.respondedRequestIds, response.requestId],
            })),
          readThreadSnapshot: () => unimplemented("readThreadSnapshot unused in test"),
          rollbackThread: () => unimplemented("rollbackThread unused in test"),
          // Like Codex, forking an archived source unarchives it.
          forkThread: ({ sourceProviderThread, targetThreadId }) =>
            Effect.sync(() => {
              archivedNativeThreadIds.delete(sourceProviderThread.nativeThreadRef?.nativeId);
              return {
                ...sourceProviderThread,
                appThreadId: targetThreadId,
                nativeThreadRef: null,
              };
            }),
        } satisfies ProviderAdapter.ProviderAdapterSessionRuntime;
      }),
  });
});

function layerTest(input: {
  readonly state: Ref.Ref<TestProviderRuntimeState>;
  readonly idleTimeoutMs?: number;
  readonly adapterLayer?: Layer.Layer<ProviderAdapterRegistry.ProviderAdapterRegistryV2>;
  readonly maxIdlePinMs?: number;
  readonly failEventStream?: boolean;
  readonly normalizeThreadLoadModelSelection?: (selection: ModelSelection) => ModelSelection;
  readonly capabilities?: OrchestrationV2ProviderCapabilities;
  readonly extensionStatuses?: OrchestrationV2ProviderSession["extensionStatuses"];
  readonly startupPhase?: string;
  readonly mcpConfigs?: Ref.Ref<
    ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
  >;
  readonly beforeOpen?: (input: {
    readonly providerSessionId: ProviderSessionId;
    readonly initialProviderItemIdentityVersion?: 2;
  }) => Effect.Effect<void>;
  readonly failReleaseEventWrites?: boolean;
  readonly flakyReleaseWrites?: FlakyReleaseWrites;
  readonly pauseAttachWrite?: Parameters<typeof layerPausingAttachEventSink>[0];
  readonly beforeUnchangedWrite?: Ref.Ref<Effect.Effect<void>>;
  readonly beforeTurnItemsWrite?: Ref.Ref<ReadonlyArray<Effect.Effect<void>>>;
  readonly pauseResolve?: {
    readonly armed: Ref.Ref<boolean>;
    readonly paused: Deferred.Deferred<void>;
  };
  readonly hasPendingBackgroundWork?: Effect.Effect<boolean>;
  readonly hasPendingBackgroundWorkForThread?: Effect.Effect<boolean>;
  readonly backgroundTasksEndWithProcess?: boolean;
  readonly canResumeAfterRestart?: boolean;
  readonly runtimeIdleTimeoutMs?: number;
  readonly hangSessionScopeClose?: boolean;
  readonly startTurn?: Effect.Effect<void, ProviderAdapter.ProviderAdapterProtocolError>;
  readonly feedbackModes?: Array<string | undefined>;
  readonly prepareCompaction?: ProviderAdapter.ProviderAdapterSessionRuntime["prepareCompaction"];
  readonly interruptTurn?: Effect.Effect<void>;
  readonly beforeUnload?: Effect.Effect<void>;
  readonly confirmsRetirement?: boolean;
  readonly confirmsSessionRetirement?: boolean;
  readonly beforeScopeClose?: (input: {
    readonly providerSessionId: ProviderSessionId;
    readonly generation: number;
  }) => Effect.Effect<void>;
  readonly unloads?: Queue.Queue<string>;
  readonly archive?: Effect.Effect<void, ProviderAdapter.ProviderAdapterProtocolError>;
  readonly spawnBeforeOpen?: boolean;
  readonly scopeCloseReached?: Deferred.Deferred<void>;
  readonly finishScopeClose?: Deferred.Deferred<void>;
  readonly scopeClosed?: Deferred.Deferred<void>;
  readonly scopeCloseGate?: Deferred.Deferred<void>;
  readonly eventStreamsEnded?: Queue.Queue<ProviderSessionId>;
  readonly runtime?: Partial<ProviderAdapter.ProviderAdapterSessionRuntime>;
  readonly retired?: Deferred.Deferred<void>;
  readonly superseded?: Deferred.Deferred<void>;
  readonly releaseRecorded?: Deferred.Deferred<void>;
  readonly pauseReleaseStatusWrite?: {
    readonly paused: Deferred.Deferred<void>;
    readonly resume: Deferred.Deferred<void>;
  };
  readonly serverSettingsLayer?: ReturnType<typeof ServerSettings.layerTest>;
  readonly installationGateLayer?: Layer.Layer<ProviderInstallationGate.ProviderInstallationGate>;
  readonly portDiscoveryLayer?: Layer.Layer<PortScanner.PortDiscovery>;
  readonly commandOutputLayer?: Layer.Layer<CommandOutputHub.CommandOutputHub>;
  readonly toolCallSweepGate?: ToolCallSweepGate;
}) {
  const layerConfiguredEventSink =
    input.flakyReleaseWrites !== undefined
      ? layerFlakyReleaseEventSink(input.flakyReleaseWrites)
      : input.pauseAttachWrite !== undefined
        ? layerPausingAttachEventSink(input.pauseAttachWrite)
        : input.beforeUnchangedWrite !== undefined
          ? layerBeforeUnchangedWriteEventSink(
              input.beforeUnchangedWrite,
              input.beforeTurnItemsWrite,
            )
          : input.failReleaseEventWrites
            ? layerFailingReleaseEventSink
            : input.releaseRecorded !== undefined
              ? layerReleaseRecordedEventSink(input.releaseRecorded)
              : input.pauseReleaseStatusWrite !== undefined
                ? layerPausingReleaseStatusEventSink(input.pauseReleaseStatusWrite)
                : layerTestEventSink;
  const layerDefaultRegistry = Layer.unwrap(
    makeProviderAdapter(input.state, {
      failEventStream: input.failEventStream ?? false,
      ...(input.normalizeThreadLoadModelSelection === undefined
        ? {}
        : { normalizeThreadLoadModelSelection: input.normalizeThreadLoadModelSelection }),
      ...(input.capabilities === undefined ? {} : { capabilities: input.capabilities }),
      ...(input.extensionStatuses === undefined
        ? {}
        : { extensionStatuses: input.extensionStatuses }),
      ...(input.startupPhase === undefined ? {} : { startupPhase: input.startupPhase }),
      ...(input.mcpConfigs === undefined ? {} : { mcpConfigs: input.mcpConfigs }),
      ...(input.beforeOpen === undefined ? {} : { beforeOpen: input.beforeOpen }),
      ...(input.hasPendingBackgroundWork === undefined
        ? {}
        : { hasPendingBackgroundWork: input.hasPendingBackgroundWork }),
      ...(input.hasPendingBackgroundWorkForThread === undefined
        ? {}
        : { hasPendingBackgroundWorkForThread: input.hasPendingBackgroundWorkForThread }),
      ...(input.backgroundTasksEndWithProcess === undefined
        ? {}
        : { backgroundTasksEndWithProcess: input.backgroundTasksEndWithProcess }),
      ...(input.canResumeAfterRestart === undefined
        ? {}
        : { canResumeAfterRestart: input.canResumeAfterRestart }),
      ...(input.runtimeIdleTimeoutMs === undefined
        ? {}
        : { runtimeIdleTimeoutMs: input.runtimeIdleTimeoutMs }),
      ...(input.hangSessionScopeClose === undefined
        ? {}
        : { hangSessionScopeClose: input.hangSessionScopeClose }),
      ...(input.startTurn === undefined ? {} : { startTurn: input.startTurn }),
      ...(input.feedbackModes === undefined ? {} : { feedbackModes: input.feedbackModes }),
      ...(input.prepareCompaction === undefined
        ? {}
        : { prepareCompaction: input.prepareCompaction }),
      ...(input.interruptTurn === undefined ? {} : { interruptTurn: input.interruptTurn }),
      ...(input.beforeUnload === undefined ? {} : { beforeUnload: input.beforeUnload }),
      ...(input.confirmsRetirement === undefined
        ? {}
        : { confirmsRetirement: input.confirmsRetirement }),
      ...(input.confirmsSessionRetirement === undefined
        ? {}
        : { confirmsSessionRetirement: input.confirmsSessionRetirement }),
      ...(input.beforeScopeClose === undefined ? {} : { beforeScopeClose: input.beforeScopeClose }),
      ...(input.unloads === undefined ? {} : { unloads: input.unloads }),
      ...(input.archive === undefined ? {} : { archive: input.archive }),
      ...(input.spawnBeforeOpen === undefined ? {} : { spawnBeforeOpen: input.spawnBeforeOpen }),
      ...(input.scopeCloseReached === undefined
        ? {}
        : { scopeCloseReached: input.scopeCloseReached }),
      ...(input.finishScopeClose === undefined ? {} : { finishScopeClose: input.finishScopeClose }),
      ...(input.scopeClosed === undefined ? {} : { scopeClosed: input.scopeClosed }),
      ...(input.scopeCloseGate === undefined ? {} : { scopeCloseGate: input.scopeCloseGate }),
      ...(input.eventStreamsEnded === undefined
        ? {}
        : { eventStreamsEnded: input.eventStreamsEnded }),
      ...(input.runtime && { runtime: input.runtime }),
    }).pipe(
      Effect.map((adapter) =>
        ProviderAdapterRegistry.layerSingle({
          ...adapter,
          ...(input.retired && { retired: Deferred.await(input.retired) }),
          ...(input.superseded && { superseded: Deferred.await(input.superseded) }),
        }),
      ),
    ),
  );
  const layerRegistry = input.adapterLayer ?? layerDefaultRegistry;
  const layerConfiguredMcpRegistry =
    input.pauseResolve === undefined
      ? layerTestMcpRegistry
      : layerPausingMcpRegistry(input.pauseResolve);
  const layerProjectMetadata = ProjectEnrichmentService.layer.pipe(
    Layer.provide(RepositoryIdentityResolver.layer),
    Layer.provide(ProjectFaviconResolver.layer.pipe(Layer.provide(T3ProjectFileLoader.layer))),
    Layer.provideMerge(WorkspacePaths.layer),
  );
  const layerTestProjectService = RuntimeLayer.layerProjectService.pipe(
    Layer.provide(layerProjectMetadata),
    Layer.provide(layerRealGit),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provideMerge(ProjectStore.layer),
    Layer.provide(layerTestDatabase),
  );
  const layerProviderEventIngestorTest = ProviderEventIngestor.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ProviderInstanceRegistry.layerEmpty,
        layerConfiguredEventSink,
        IdAllocator.layer,
        layerTestStores,
        ThreadCommandExecutor.layer,
      ).pipe(Layer.provideMerge(layerRealGit)),
    ),
  );
  const layerCommandOutputHub =
    input.commandOutputLayer ??
    CommandOutputHub.layer.pipe(
      Layer.provide(Layer.merge(layerConfiguredEventSink, layerTestStores)),
    );
  return Layer.mergeAll(
    layerTestStores,
    ThreadOwnership.layer.pipe(Layer.provide(layerTestStores)),
    ThreadLifecycleGuard.layer.pipe(Layer.provide(layerTestDatabase)),
    EffectOutbox.layer.pipe(Layer.provide(layerTestDatabase)),
    layerConfiguredEventSink,
    layerTestProjectService,
    EffectOutbox.layer.pipe(Layer.provide(layerTestDatabase)),
    IdAllocator.layer,
    layerConfiguredMcpRegistry,
    McpProviderSessions.layer,
    ThreadCommandExecutor.layer,
    AgentPullRequestEnds.layer,
    ProviderSessionManager.layerWithOptions({
      ...(input.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: input.idleTimeoutMs }),
      ...(input.maxIdlePinMs === undefined ? {} : { maxIdlePinMs: input.maxIdlePinMs }),
    }).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          AgentPullRequestEnds.layer,
          layerRegistry.pipe(Layer.provideMerge(McpProviderSessions.layer)),
          layerCommandOutputHub,
          layerConfiguredEventSink,
          IdAllocator.layer,
          layerProviderEventIngestorTest,
          layerConfiguredMcpRegistry,
          layerTestStores,
          input.installationGateLayer ?? ProviderInstallationGate.layer,
          ThreadCommandExecutor.layer,
          ...(input.serverSettingsLayer === undefined ? [] : [input.serverSettingsLayer]),
          layerTestProjectService,
          ...(input.portDiscoveryLayer === undefined ? [] : [input.portDiscoveryLayer]),
          ...(input.toolCallSweepGate === undefined
            ? []
            : [layerGatedToolCallSweepProjectionStore(input.toolCallSweepGate)]),
        ),
      ),
    ),
  ).pipe(
    Layer.provideMerge(ThreadViewers.layer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
}

const fakeHttpServer = HttpServer.HttpServer.of({
  address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 43123),
  serve: (() => Effect.void) as HttpServer.HttpServer["Service"]["serve"],
});

const fakeEnvironment = ServerEnvironment.ServerEnvironment.of({
  getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-provider-session-manager")),
  getDescriptor: Effect.die("unused"),
});

const layerTestMcpRegistry = Layer.effect(
  McpSessionRegistry.McpSessionRegistry,
  McpSessionRegistry.__testing.make(),
).pipe(
  Layer.provide(Layer.succeed(HttpServer.HttpServer, fakeHttpServer)),
  Layer.provide(Layer.succeed(ServerEnvironment.ServerEnvironment, fakeEnvironment)),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

// 从调用方取得当前会话管理器及其存储，尤其是重启场景中的新实例。
const layerSessionExecutor = EffectWorker.layerExecutor.pipe(
  Layer.provide(
    Layer.mergeAll(
      RunFinalizationService.layer.pipe(Layer.provide(CheckpointCaptureService.layer)),
      ProviderThreadLifecycleService.layer,
      CheckpointRollbackService.layer,
      ProviderTurnControlService.layer,
      ProviderTurnStartService.layer,
      RuntimeRequestService.layer,
      ThreadTitleRegenerationService.layer,
    ),
  ),
  Layer.provide(Layer.merge(ThreadManagementService.layer, RunExecutionService.layer)),
  Layer.provide(
    Layer.mergeAll(Orchestrator.layer, ProviderAuthService.layer, layerThreadWorktreeRestore),
  ),
  Layer.provide(
    Layer.mergeAll(
      CommandPolicy.layer,
      CommandReceiptStore.layer,
      ContextHandoffService.layer,
      ProviderSwitchService.layer,
      ThreadForkService.layer,
      DelegateLaunches.layer,
      McpAppModelContext.layer,
      PreviewAgentActivity.layer,
      TurnItemPositionStore.layer,
      CheckpointService.layer,
      RuntimePolicy.layerFromProjectStore,
    ),
  ),
  Layer.provide(
    Layer.mergeAll(
      CheckpointStore.layer,
      WorkspaceFolders.layer,
      AgentSourceControlEnvironment.layer,
    ),
  ),
  Layer.provide(
    Layer.mergeAll(
      TaskFolderStore.layer,
      ProviderInstanceRegistry.layerEmpty,
      ServerSettings.layerTest(),
      layerWorkerSupport,
    ),
  ),
);

const layerRetirementWorker = EffectWorker.layerWithOptions({
  workerId: "retirement-worker",
  maxAttempts: 1,
}).pipe(Layer.provide(layerSessionExecutor));

const layerPausingMcpRegistry = (pause: {
  readonly armed: Ref.Ref<boolean>;
  readonly paused: Deferred.Deferred<void>;
}) =>
  Layer.effect(
    McpSessionRegistry.McpSessionRegistry,
    Effect.gen(function* () {
      const delegate = yield* McpSessionRegistry.McpSessionRegistry;
      return McpSessionRegistry.McpSessionRegistry.of({
        ...delegate,
        resolve: (rawToken) =>
          Ref.getAndSet(pause.armed, false).pipe(
            Effect.flatMap((armed) =>
              armed
                ? Deferred.succeed(pause.paused, undefined).pipe(Effect.andThen(Effect.never))
                : delegate.resolve(rawToken),
            ),
          ),
      });
    }),
  ).pipe(Layer.provide(layerTestMcpRegistry));

const seedBrowserAccessProject = (projectId: ProjectId) =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    const at = "2026-01-01T00:00:00.000Z";
    yield* projects.apply({
      aggregateKind: "project",
      aggregateId: projectId,
      sequence: 1,
      occurredAt: at,
      eventId: EventId.make(`project:${projectId}`),
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "Browser access project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: null,
        scripts: [],
        createdAt: at,
        updatedAt: at,
      },
    });
  });

// Settings reads fail after the first `readsBeforeFailure`, as when the secret store can't be read.
const unreadableSettings =
  (readsBeforeFailure: number) => (layer: ReturnType<typeof ServerSettings.layerTest>) =>
    Layer.effect(
      ServerSettings.ServerSettingsService,
      Effect.gen(function* () {
        const service = yield* ServerSettings.ServerSettingsService;
        let reads = 0;
        return ServerSettings.ServerSettingsService.of({
          ...service,
          getSettings: Effect.suspend(() =>
            reads++ < readsBeforeFailure
              ? service.getSettings
              : Effect.fail(
                  new ServerSettingsError({
                    settingsPath: "settings.json",
                    operation: "read-secret",
                  }),
                ),
          ),
        });
      }),
    ).pipe(Layer.provide(layer));

function runBrowserAccessScenario(input: {
  readonly enableAgentBrowserAccess: boolean;
  readonly projectOverride: boolean;
  readonly deviceOverride?: boolean;
  readonly enableAgentDeviceAccess?: boolean;
  readonly enableDeviceSupport?: boolean;
  readonly createThread?: boolean;
  readonly projectExists?: boolean;
  readonly delegatedBy?: ThreadId;
  readonly toolOverrides?: ThreadToolOverrides;
  readonly settingsUnreadable?: boolean;
  readonly settingsReadsBeforeFailure?: number;
  readonly mcpServers?: ServerSettingsType["mcpServers"];
  readonly projectMcpServers?: McpServerProjectOverrides;
  readonly disabledAgentMcpServers?: ReadonlyArray<string>;
}) {
  return Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const mcpConfigs = yield* Ref.make<
      ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
    >([]);
    const projectId = ProjectId.make("project-provider-session-manager-browser-access");
    const threadId = ThreadId.make("thread-provider-session-manager-browser-access");

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      if (input.projectExists !== false) {
        yield* seedBrowserAccessProject(projectId);
      }
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      if (input.createThread !== false) {
        yield* eventSink.write({
          events: [
            // A delegated child's parent must exist for the lifecycle ownership check.
            ...(input.delegatedBy === undefined
              ? []
              : [
                  yield* makeThreadCreatedEvent({
                    idAllocator,
                    threadId: input.delegatedBy,
                    now,
                    projectId,
                  }),
                ]),
            yield* makeThreadCreatedEvent({
              idAllocator,
              threadId,
              now,
              projectId,
              ...(input.delegatedBy === undefined ? {} : { delegatedBy: input.delegatedBy }),
              ...(input.toolOverrides === undefined ? {} : { toolOverrides: input.toolOverrides }),
            }),
          ],
        });
      }
      yield* manager
        .open({ threadId, providerSessionId, modelSelection, runtimePolicy })
        .pipe(Effect.ignore);
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 1_000,
          mcpConfigs,
          serverSettingsLayer: (input.settingsUnreadable === true ||
            input.settingsReadsBeforeFailure !== undefined
            ? unreadableSettings(input.settingsReadsBeforeFailure ?? 0)
            : (layer: ReturnType<typeof ServerSettings.layerTest>) => layer)(
            ServerSettings.layerTest({
              enableAgentBrowserAccess: input.enableAgentBrowserAccess,
              ...(input.mcpServers === undefined ? {} : { mcpServers: input.mcpServers }),
              ...(input.disabledAgentMcpServers === undefined
                ? {}
                : { disabledAgentMcpServers: input.disabledAgentMcpServers }),
              ...(input.enableAgentDeviceAccess === undefined
                ? {}
                : { enableAgentDeviceAccess: input.enableAgentDeviceAccess }),
              ...(input.enableDeviceSupport === undefined
                ? {}
                : { enableDeviceSupport: input.enableDeviceSupport }),
              projectSettingsOverrides: {
                [projectId]: {
                  enableAgentBrowserAccess: input.projectOverride,
                  ...(input.deviceOverride === undefined
                    ? {}
                    : { enableAgentDeviceAccess: input.deviceOverride }),
                  ...(input.projectMcpServers === undefined
                    ? {}
                    : { mcpServers: input.projectMcpServers }),
                },
              },
            }),
          ),
        }),
      ),
    );

    return (yield* Ref.get(mcpConfigs))[0];
  });
}

function makePendingRuntimeRequestEvents(input: {
  readonly idAllocator: IdAllocator.IdAllocatorV2["Service"];
  readonly threadId: ThreadId;
  readonly providerSessionId: ProviderSessionId;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly now: DateTime.Utc;
}) {
  return Effect.gen(function* () {
    const requestId = yield* input.idAllocator.allocate.runtimeRequest({
      driver: CODEX_DRIVER,
      nativeRequestId: "pending-approval",
    });
    const nodeId = input.idAllocator.derive.approvalNode({ requestId });
    const node = {
      id: nodeId,
      threadId: input.threadId,
      runId: null,
      parentNodeId: null,
      rootNodeId: nodeId,
      kind: "approval_request" as const,
      status: "waiting" as const,
      countsForRun: false,
      providerThreadId: input.providerThread.id,
      providerTurnId: null,
      nativeItemRef: null,
      runtimeRequestId: requestId,
      checkpointScopeId: null,
      startedAt: input.now,
      completedAt: null,
    };
    const request = {
      id: requestId,
      nodeId,
      providerTurnId: null,
      nativeRequestRef: {
        driver: CODEX_DRIVER,
        nativeId: "pending-approval",
        strength: "strong" as const,
      },
      kind: "command" as const,
      status: "pending" as const,
      responseCapability: {
        type: "live" as const,
        providerSessionId: input.providerSessionId,
      },
      createdAt: input.now,
      resolvedAt: null,
    };
    const turnItem = {
      id: input.idAllocator.derive.approvalTurnItem({ requestId }),
      threadId: input.threadId,
      runId: null,
      nodeId,
      providerThreadId: input.providerThread.id,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "waiting" as const,
      title: null,
      startedAt: input.now,
      completedAt: null,
      updatedAt: input.now,
      type: "approval_request" as const,
      requestId,
      requestKind: "command" as const,
    };
    const events = [
      {
        id: yield* input.idAllocator.allocate.event({
          threadId: input.threadId,
          providerSessionId: input.providerSessionId,
        }),
        type: "node.updated" as const,
        threadId: input.threadId,
        nodeId,
        driver: CODEX_DRIVER,
        occurredAt: input.now,
        payload: node,
      },
      {
        id: yield* input.idAllocator.allocate.event({
          threadId: input.threadId,
          providerSessionId: input.providerSessionId,
        }),
        type: "runtime-request.updated" as const,
        threadId: input.threadId,
        nodeId,
        driver: CODEX_DRIVER,
        occurredAt: input.now,
        payload: request,
      },
      {
        id: yield* input.idAllocator.allocate.event({
          threadId: input.threadId,
          providerSessionId: input.providerSessionId,
        }),
        type: "turn-item.updated" as const,
        threadId: input.threadId,
        nodeId,
        driver: CODEX_DRIVER,
        occurredAt: input.now,
        payload: turnItem,
      },
    ] satisfies ReadonlyArray<OrchestrationV2DomainEvent>;
    const providerEvents = [
      {
        type: "runtime_request.updated" as const,
        driver: CODEX_DRIVER,
        threadId: input.threadId,
        runtimeRequest: request,
      },
      {
        type: "node.updated" as const,
        driver: CODEX_DRIVER,
        node,
      },
      {
        type: "turn_item.updated" as const,
        driver: CODEX_DRIVER,
        turnItem,
      },
    ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>;
    return { events, providerEvents, requestId, nodeId };
  });
}

const nativeGateOperations = [
  "open",
  "reuse",
  "ensure",
  "ensure-new",
  "resume",
  "fork",
  "rollback",
  "start",
] as const;
type NativeGateOperation = (typeof nativeGateOperations)[number];
const piGateSelection = {
  instanceId: ProviderInstanceId.make("pi"),
  model: "test-pi",
} satisfies ModelSelection;
const PI_DRIVER = ProviderDriverKind.make("pi");

function testNativeGate(
  operation: NativeGateOperation,
  legacy?: "session" | "binding",
  registryDrift = false,
) {
  return Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const rawCalls = yield* Ref.make<ReadonlyArray<string>>([]);
    const rawFactories: string[] = [];
    const registryDriver = yield* Ref.make(PI_DRIVER);
    const expectedTarget = yield* Ref.make<OrchestrationV2ProviderThread | undefined>(undefined);
    const adapterLayer = Layer.unwrap(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const record = (method: string, providerSessionId: ProviderSessionId) => {
          rawFactories.push(method);
          return Effect.gen(function* () {
            yield* Ref.update(rawCalls, (calls) => [...calls, method]);
            const target = yield* Ref.get(expectedTarget);
            assert.isDefined(target);
            const rows = yield* sql<{
              readonly driver: string;
              readonly thread_id: string;
              readonly provider_instance_id: string;
              readonly provider_session_id: string | null;
              readonly origin: string | null;
              readonly bindings: number;
              readonly sessions: number;
            }>`SELECT p.driver, p.thread_id, p.provider_instance_id, p.provider_session_id,
              json_extract(p.payload_json, '$.nativeSessionOrigin.state') AS origin,
              (SELECT count(*) FROM orchestration_v2_native_session_bindings b
                WHERE b.provider_thread_id = p.provider_thread_id AND b.thread_id = p.thread_id
                  AND b.driver = p.driver AND b.provider_instance_id = p.provider_instance_id) AS bindings,
              (SELECT count(*) FROM orchestration_v2_projection_provider_session_bindings b
                JOIN orchestration_v2_projection_provider_sessions s ON s.provider_session_id = b.provider_session_id
                WHERE b.thread_id = p.thread_id AND b.provider_session_id = ${providerSessionId}
                  AND s.driver = p.driver AND s.provider_instance_id = p.provider_instance_id) AS sessions
            FROM orchestration_v2_projection_provider_threads p WHERE p.provider_thread_id = ${target.id}`.pipe(
              Effect.orDie,
            );
            assert.equal(rows.length, 1);
            const row = rows[0]!;
            assert.equal(row.driver, PI_DRIVER);
            assert.equal(row.thread_id, target.appThreadId);
            assert.equal(row.provider_instance_id, piGateSelection.instanceId);
            if (target.nativeSessionOrigin === undefined)
              assert.include([null, "may_exist"], row.origin);
            else assert.equal(row.origin, target.nativeSessionOrigin.state);
            assert.isAbove(row.bindings, 0);
            if (target.providerSessionId === null) {
              assert.isNull(row.provider_session_id);
              assert.isAbove(row.sessions, 0);
            } else {
              assert.equal(row.provider_session_id, providerSessionId);
            }
            return {
              ...target,
              nativeThreadRef: {
                driver: PI_DRIVER,
                nativeId: `new-native-${method}`,
                strength: "strong" as const,
              },
            };
          });
        };
        const adapter = ProviderAdapter.ProviderAdapter.of({
          driver: PI_DRIVER,
          instanceId: piGateSelection.instanceId,
          getCapabilities: () => Effect.succeed(CodexCapabilities),
          planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
          openSession: (input) =>
            record("open", input.providerSessionId).pipe(
              Effect.map(() => {
                const target = DateTime.makeUnsafe("2026-11-06T00:00:00Z");
                const runtime: ProviderAdapter.ProviderAdapterSessionRuntime = {
                  driver: PI_DRIVER,
                  instanceId: piGateSelection.instanceId,
                  providerSessionId: input.providerSessionId,
                  providerSession: {
                    ...makeProviderSession({
                      providerSessionId: input.providerSessionId,
                      now: target,
                      cwd: input.runtimePolicy.cwd ?? process.cwd(),
                    }),
                    driver: PI_DRIVER,
                    providerInstanceId: piGateSelection.instanceId,
                  },
                  events: Stream.never,
                  ensureThread: () => record("ensure", input.providerSessionId),
                  resumeThread: () => record("resume", input.providerSessionId),
                  forkThread: () =>
                    record("fork", input.providerSessionId).pipe(
                      Effect.map((thread) => ({
                        ...thread,
                        id: ProviderThreadId.make("pi:new-fork-native-id"),
                      })),
                    ),
                  rollbackThread: () =>
                    record("rollback", input.providerSessionId).pipe(
                      Effect.map((providerThread) => ({
                        providerThread,
                        providerTurns: [],
                        messages: [],
                        runtimeRequests: [],
                      })),
                    ),
                  startTurn: () => record("start", input.providerSessionId).pipe(Effect.asVoid),
                  steerTurn: () => Effect.void,
                  interruptTurn: () => Effect.void,
                  respondToRuntimeRequest: () => Effect.void,
                  readThreadSnapshot: () => unimplemented("snapshot unused in native gate test"),
                };
                return runtime;
              }),
            ),
        });
        return Layer.succeed(ProviderAdapterRegistry.ProviderAdapterRegistryV2, {
          get: () => Ref.get(registryDriver).pipe(Effect.map((driver) => ({ ...adapter, driver }))),
          list: () => Effect.succeed([piGateSelection.instanceId]),
        });
      }),
    ).pipe(Layer.provide(layerTestDatabase), Layer.orDie);
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const eventSink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const projection = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("native-gate-target");
      const ownerId = ThreadId.make("native-gate-owner");
      const sourceId = ThreadId.make("native-gate-source");
      const providerSessionId = ProviderSessionId.make("native-gate-runtime-session");
      const target: OrchestrationV2ProviderThread = {
        ...makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
        id: ProviderThreadId.make("pi:native-gate-target"),
        driver: PI_DRIVER,
        providerInstanceId: piGateSelection.instanceId,
        providerSessionId: null,
        nativeThreadRef: null,
        status: "not_loaded",
        nativeSessionOrigin: { version: 1, state: "unstarted" },
      };
      const gated: OrchestrationV2ProviderThread = {
        ...target,
        providerSessionId,
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        nativeSessionOrigin: { version: 1, state: "may_exist" },
      };
      const owner: OrchestrationV2ProviderThread = {
        ...gated,
        id: ProviderThreadId.make("pi:native-gate-owner"),
        appThreadId: ownerId,
      };
      const source: OrchestrationV2ProviderThread = {
        ...gated,
        id: ProviderThreadId.make("pi:native-gate-source"),
        appThreadId: sourceId,
        providerSessionId: ProviderSessionId.make("native-gate-different-source-session"),
        nativeThreadRef: { driver: PI_DRIVER, nativeId: "source-native", strength: "strong" },
      };
      const persist = (provider: OrchestrationV2ProviderThread) =>
        Effect.gen(function* () {
          yield* eventSink.write({
            events: [
              {
                id: yield* ids.allocate.event({ threadId }),
                type: "provider-thread.updated",
                threadId,
                occurredAt: now,
                payload: provider,
              },
            ],
          });
        });
      const threads = [];
      for (const provider of [owner, source, target]) {
        const event = yield* makeThreadCreatedEvent({
          idAllocator: ids,
          threadId: provider.appThreadId!,
          now,
        });
        threads.push({
          ...event,
          payload: {
            ...event.payload,
            providerInstanceId: piGateSelection.instanceId,
            modelSelection: piGateSelection,
            activeProviderThreadId: provider.id,
          },
        });
      }
      yield* eventSink.write({ events: threads });
      yield* persist(owner);
      yield* persist(source);
      yield* persist(target);
      let runtime: ProviderAdapter.ProviderAdapterSessionRuntime | undefined;
      if (operation !== "open") {
        yield* Ref.set(expectedTarget, owner);
        runtime = yield* manager.open({
          threadId: ownerId,
          providerThreadId: owner.id,
          providerSessionId,
          modelSelection: piGateSelection,
          runtimePolicy,
        });
        assert.deepEqual(yield* Ref.get(rawCalls), ["open"]);
        yield* Ref.set(rawCalls, []);
        rawFactories.length = 0;
      }
      if (registryDrift) yield* Ref.set(registryDriver, CODEX_DRIVER);
      const invoke = (provider: OrchestrationV2ProviderThread = gated) =>
        Effect.gen(function* () {
          if (operation === "open" || operation === "reuse")
            return yield* manager.open({
              threadId,
              providerThreadId: provider.id,
              providerSessionId,
              modelSelection: piGateSelection,
              runtimePolicy,
            });
          const active = (yield* manager.get(providerSessionId)).pipe(Option.getOrThrow);
          assert.strictEqual(active, runtime);
          switch (operation) {
            case "ensure":
            case "ensure-new":
              return yield* active.ensureThread({
                threadId,
                providerSessionId,
                existingProviderThread: provider,
                modelSelection: piGateSelection,
                runtimePolicy,
                ...(operation === "ensure-new" ? { forceNewNativeThread: true } : {}),
              });
            case "resume":
              return yield* active.resumeThread({
                threadId,
                providerThread: provider,
                modelSelection: piGateSelection,
                runtimePolicy,
              });
            case "fork":
              return yield* active.forkThread({
                targetThreadId: threadId,
                sourceProviderThread: source,
                modelSelection: piGateSelection,
                runtimePolicy,
              });
            case "rollback":
              return yield* active.rollbackThread({
                providerThread: provider,
                target: {
                  type: "thread_start",
                  checkpointId: CheckpointId.make("native-gate-checkpoint"),
                  appRunOrdinal: 0,
                },
                providerThreadTurns: [],
              });
            case "start": {
              const runId = ids.derive.run({ threadId, ordinal: 1 });
              return yield* active.startTurn({
                appThread: yield* projection.getThread(threadId),
                threadId,
                runId,
                runOrdinal: 1,
                providerTurnOrdinal: 1,
                attemptId: ids.derive.runAttempt({ runId, attemptOrdinal: 1 }),
                rootNodeId: ids.derive.rootNode({ runId }),
                providerThread: provider,
                message: {
                  createdBy: "user",
                  creationSource: "web",
                  messageId: yield* ids.allocate.message({ threadId, ordinal: 1 }),
                  text: "gate test",
                  attachments: [],
                },
                modelSelection: piGateSelection,
                runtimePolicy,
              });
            }
          }
        });
      const blocked = (action: ReturnType<typeof invoke>) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(action);
          assert.isTrue(Exit.isFailure(exit));
          if (Exit.isFailure(exit)) {
            const hasGateError = (error: unknown): boolean =>
              error instanceof Error &&
              (error.name === "NativeSessionGateError" || hasGateError(error.cause));
            assert.isTrue(hasGateError(Cause.squash(exit.cause)));
          }
        });
      yield* Ref.set(expectedTarget, gated);
      if (legacy === undefined) {
        const decoy = { ...gated, id: ProviderThreadId.make("pi:native-gate-other-legacy") };
        yield* persist(decoy);
        yield* sql`UPDATE orchestration_v2_projection_provider_threads SET payload_json = json_remove(payload_json, '$.nativeSessionOrigin') WHERE provider_thread_id = ${decoy.id}`;
        const thread = yield* projection.getThread(threadId);
        yield* eventSink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: now,
              payload: { ...thread, activeProviderThreadId: target.id },
            },
          ],
        });
        yield* blocked(invoke());
        assert.deepEqual(yield* Ref.get(rawCalls), []);
        assert.deepEqual(rawFactories, []);
        const rolledBack = yield* Effect.exit(
          sql.withTransaction(
            persist(gated).pipe(Effect.andThen(Effect.fail("gate-transaction-rollback"))),
          ),
        );
        assert.isTrue(Exit.isFailure(rolledBack));
        yield* blocked(invoke());
        assert.deepEqual(yield* Ref.get(rawCalls), []);
        assert.deepEqual(rawFactories, []);
        const rows = yield* sql<{
          readonly origin: string;
          readonly provider_session_id: string | null;
          readonly bindings: number;
        }>`SELECT json_extract(payload_json, '$.nativeSessionOrigin.state') AS origin, provider_session_id, (SELECT count(*) FROM orchestration_v2_native_session_bindings b WHERE b.provider_thread_id = p.provider_thread_id) AS bindings FROM orchestration_v2_projection_provider_threads p WHERE provider_thread_id = ${target.id}`;
        assert.deepEqual(rows, [{ origin: "unstarted", provider_session_id: null, bindings: 0 }]);
        yield* persist(gated);
      } else {
        const { nativeSessionOrigin: _origin, ...legacyProvider } = gated;
        const provider =
          legacy === "session"
            ? legacyProvider
            : {
                ...legacyProvider,
                providerSessionId: null,
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                nativeThreadRef: {
                  driver: PI_DRIVER,
                  nativeId: "legacy-native",
                  strength: "strong" as const,
                },
              };
        yield* persist(provider);
        if (legacy === "binding") {
          yield* eventSink.write({
            events: [
              {
                id: yield* ids.allocate.event({ threadId }),
                type: "provider-session.attached",
                threadId,
                occurredAt: now,
                payload: {
                  ...makeProviderSession({ providerSessionId, now, cwd: process.cwd() }),
                  driver: PI_DRIVER,
                  providerInstanceId: piGateSelection.instanceId,
                },
              },
            ],
          });
        }
        // Model an existing database written before origin was introduced.
        yield* sql`UPDATE orchestration_v2_projection_provider_threads SET payload_json = json_remove(payload_json, '$.nativeSessionOrigin') WHERE provider_thread_id = ${target.id}`;
        yield* Ref.set(expectedTarget, provider);
      }
      if (operation === "rollback" || operation === "start")
        yield* manager.open({
          threadId,
          providerThreadId: target.id,
          providerSessionId,
          modelSelection: piGateSelection,
          runtimePolicy,
        });
      const result = yield* invoke();
      if (operation === "reuse") assert.strictEqual(result, runtime);
      else
        assert.deepEqual(yield* Ref.get(rawCalls), [
          operation === "ensure-new" ? "ensure" : operation,
        ]);
      if (operation === "fork") {
        assert.isDefined(result);
        assert.equal(
          (result as OrchestrationV2ProviderThread).id,
          ProviderThreadId.make("pi:new-fork-native-id"),
        );
        assert.notEqual((result as OrchestrationV2ProviderThread).id, gated.id);
        assert.notEqual(source.providerSessionId, providerSessionId);
      }
      if (legacy === undefined) {
        const calls = yield* Ref.get(rawCalls);
        const factories = [...rawFactories];
        yield* sql`UPDATE orchestration_v2_projection_provider_threads
          SET payload_json = json_set(payload_json, '$.nativeSessionOrigin', json('{"version":1,"state":"unstarted"}'))
          WHERE provider_thread_id = ${gated.id}`;
        yield* blocked(invoke());
        assert.deepEqual(yield* Ref.get(rawCalls), calls);
        assert.deepEqual(rawFactories, factories);
        yield* persist(gated);
        for (const mismatch of [
          { providerSessionId: ProviderSessionId.make("wrong-session") },
          { appThreadId: ownerId },
          { driver: CODEX_DRIVER },
          { providerInstanceId: ProviderInstanceId.make("wrong-instance") },
        ]) {
          yield* persist({ ...gated, ...mismatch });
          yield* blocked(invoke());
          assert.deepEqual(yield* Ref.get(rawCalls), calls);
          assert.deepEqual(rawFactories, factories);
        }
        yield* persist(gated);
        if (operation !== "fork") {
          yield* blocked(invoke({ ...gated, id: ProviderThreadId.make("pi:missing-target") }));
          assert.deepEqual(yield* Ref.get(rawCalls), calls);
          assert.deepEqual(rawFactories, factories);
        }
      }
    }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60_000, adapterLayer })));
  });
}

it.effect.each(nativeGateOperations)(
  "native gate precedes %s on new and exposed runtimes and survives transaction rollback",
  (operation) => testNativeGate(operation),
);

it.effect("native gate still protects a live Pi runtime when the registry changes driver", () =>
  testNativeGate("reuse", undefined, true),
);

it.effect.each(
  (["session", "binding"] as const).flatMap((legacy) =>
    (["open", "ensure", "resume", "fork", "rollback"] as const).map((operation) => ({
      legacy,
      operation,
    })),
  ),
)(
  "native gate accepts exact legacy $legacy without origin for $operation",
  ({ legacy, operation }) => testNativeGate(operation, legacy),
);

it.effect("ProviderSessionManagerV2 opens independent sessions concurrently", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const openStartedCount = yield* Ref.make(0);
    const firstOpenStarted = yield* Deferred.make<void>();
    const secondOpenStarted = yield* Deferred.make<void>();
    const releaseOpens = yield* Deferred.make<void>();
    const beforeOpen = () =>
      Effect.gen(function* () {
        const openNumber = yield* Ref.modify(openStartedCount, (count) => [count + 1, count + 1]);
        yield* Deferred.succeed(openNumber === 1 ? firstOpenStarted : secondOpenStarted, undefined);
        yield* Deferred.await(releaseOpens);
      });

    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const firstThreadId = ThreadId.make("thread-provider-session-manager-concurrent-a");
      const secondThreadId = ThreadId.make("thread-provider-session-manager-concurrent-b");
      const firstProviderSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: firstThreadId,
      });
      const secondProviderSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: secondThreadId,
      });

      yield* eventSink.write({
        events: [
          yield* makeThreadCreatedEvent({ idAllocator, threadId: firstThreadId, now }),
          yield* makeThreadCreatedEvent({ idAllocator, threadId: secondThreadId, now }),
        ],
      });
      const firstFiber = yield* manager
        .open({
          threadId: firstThreadId,
          providerSessionId: firstProviderSessionId,
          modelSelection,
          runtimePolicy,
        })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(firstOpenStarted);
      const secondFiber = yield* manager
        .open({
          threadId: secondThreadId,
          providerSessionId: secondProviderSessionId,
          modelSelection,
          runtimePolicy,
        })
        .pipe(Effect.forkScoped);

      yield* Deferred.await(secondOpenStarted);
      assert.equal(yield* Ref.get(openStartedCount), 2);
      yield* Deferred.succeed(releaseOpens, undefined);
      const [firstRuntime, secondRuntime] = yield* Effect.all([
        Fiber.join(firstFiber),
        Fiber.join(secondFiber),
      ]);
      assert.notStrictEqual(firstRuntime, secondRuntime);
      assert.equal((yield* Ref.get(state)).openCount, 2);
    });

    yield* effect.pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60_000,
          beforeOpen,
        }),
      ),
    );
  }),
);

it.effect("otherWorkingThreads reads only the unfinished runs of threads sharing the process", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sql = yield* SqlClient.SqlClient;
      const now = yield* DateTime.now;
      const providerSessionId = idAllocator.derive.providerSession({
        providerInstanceId: modelSelection.instanceId,
      });
      const [stopped, finished, working] = ["stopped", "finished", "working"].map((name) =>
        ThreadId.make(`thread-shared-process-${name}`),
      ) as [ThreadId, ThreadId, ThreadId];
      for (const threadId of [stopped, finished, working]) {
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
      }
      const runId = idAllocator.derive.run({ threadId: working, ordinal: 1 });
      yield* eventSink.write({
        events: [
          {
            id: yield* idAllocator.allocate.event({ threadId: working }),
            type: "run.created",
            threadId: working,
            runId,
            driver: CODEX_DRIVER,
            occurredAt: now,
            payload: makeRun(working, runId, now, { status: "running" }),
          },
        ],
      });
      // Reading this finished run fails, and an unreadable thread counts as working.
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
        VALUES ('obsolete-run', ${finished}, 1, 'codex', 'completed',
          '2026-01-01T00:00:00.000Z', '{"obsolete":true}')`;
      assert.deepEqual(
        yield* manager.otherWorkingThreads({ providerSessionId, threadId: stopped }),
        [working],
      );
    }).pipe(Effect.provide(Layer.merge(layerTest({ state }), layerTestDatabase)));
  }),
);

it.effect("ProviderSessionManagerV2 closes every live session for a provider instance", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const eventStreamsEnded = yield* Queue.unbounded<ProviderSessionId>();
    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const firstThreadId = ThreadId.make("thread-provider-session-manager-logout-a");
      const secondThreadId = ThreadId.make("thread-provider-session-manager-logout-b");
      const firstProviderSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: firstThreadId,
      });
      const secondProviderSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: secondThreadId,
      });

      yield* eventSink.write({
        events: [
          yield* makeThreadCreatedEvent({ idAllocator, threadId: firstThreadId, now }),
          yield* makeThreadCreatedEvent({ idAllocator, threadId: secondThreadId, now }),
        ],
      });
      yield* manager.open({
        threadId: firstThreadId,
        providerSessionId: firstProviderSessionId,
        modelSelection,
        runtimePolicy,
      });
      yield* manager.open({
        threadId: secondThreadId,
        providerSessionId: secondProviderSessionId,
        modelSelection,
        runtimePolicy,
      });

      yield* manager.closeInstance(modelSelection.instanceId);

      assert.isTrue(Option.isNone(yield* manager.get(firstProviderSessionId)));
      assert.isTrue(Option.isNone(yield* manager.get(secondProviderSessionId)));
      assert.equal((yield* Ref.get(state)).closeCount, 2);
      // Like Codex and Claude, the fake adapter never ends its event queue; release must still stop the pump.
      const ended = [yield* Queue.take(eventStreamsEnded), yield* Queue.take(eventStreamsEnded)];
      assert.sameMembers(ended, [firstProviderSessionId, secondProviderSessionId]);
    });

    yield* effect.pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60_000,
          eventStreamsEnded,
        }),
      ),
    );
  }),
);

it.effect("an update waits for a busy shared runtime to close before replacing its tools", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const backgroundWork = yield* Ref.make(false);
    const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-update");
      const providerSessionId = idAllocator.derive.providerSession({
        providerInstanceId: modelSelection.instanceId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      const input = { threadId, providerSessionId, modelSelection, runtimePolicy };
      const runtime = yield* manager.open(input);
      const providerThread = makeProviderThread({ idAllocator, threadId, providerSessionId, now });
      yield* runtime.resumeThread({ providerThread });
      const updated = yield* Deferred.make<number>();
      const update = yield* manager.holdForTurnStart(
        {
          providerSessionId,
          providerThreadId: providerThread.id,
          runOrdinal: 1,
        },
        Effect.gen(function* () {
          const fiber = yield* gate
            .update(
              [modelSelection.instanceId],
              Effect.gen(function* () {
                yield* Deferred.succeed(updated, (yield* Ref.get(state)).closeCount);
              }),
            )
            .pipe(Effect.forkScoped({ startImmediately: true }));
          assert.isFalse(yield* Deferred.isDone(updated));
          assert.isTrue(yield* manager.isLive(providerSessionId));
          return fiber;
        }),
      );
      yield* Fiber.join(update);
      assert.equal(yield* Deferred.await(updated), 1);
      const replacement = yield* manager.open(input);
      assert.notStrictEqual(replacement, runtime);
      yield* replacement.resumeThread({ providerThread });
      assert.equal((yield* Ref.get(state)).resumeCount, 2);
      assert.equal((yield* Ref.get(state)).openCount, 2);

      // A timer that found background work must still wake for a later update.
      yield* Ref.set(backgroundWork, true);
      yield* TestClock.adjust("1 minute");
      assert.isTrue(yield* manager.isLive(providerSessionId));
      yield* Ref.set(backgroundWork, false);
      yield* gate.update([modelSelection.instanceId], Effect.void);
      assert.equal((yield* Ref.get(state)).closeCount, 2);
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60_000,
          hasPendingBackgroundWork: Ref.get(backgroundWork),
          installationGateLayer: Layer.succeed(
            ProviderInstallationGate.ProviderInstallationGate,
            gate,
          ),
        }),
      ),
    );
  }).pipe(Effect.provide(ProviderInstallationGate.layer)),
);

it.effect(
  "an update waiting on background work closes a viewed runtime at the next idle check",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const backgroundWork = yield* Ref.make(true);
      const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-update-after-background-work");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* (yield* ThreadViewers.ThreadViewers).view(threadId);
        yield* runtime.resumeThread({
          providerThread: makeProviderThread({ idAllocator, threadId, providerSessionId, now }),
        });
        const updated = yield* Deferred.make<void>();
        yield* gate
          .update([modelSelection.instanceId], Deferred.succeed(updated, undefined))
          .pipe(Effect.forkScoped({ startImmediately: true }));
        yield* TestClock.adjust("1 second");
        assert.isTrue(yield* manager.isLive(providerSessionId));

        // Work that ends without a provider event leaves the next idle check to notice.
        yield* Ref.set(backgroundWork, false);
        yield* TestClock.adjust("2 minutes");
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.isTrue(yield* Deferred.isDone(updated));
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            hasPendingBackgroundWork: Ref.get(backgroundWork),
            installationGateLayer: Layer.succeed(
              ProviderInstallationGate.ProviderInstallationGate,
              gate,
            ),
          }),
        ),
      );
    }).pipe(Effect.provide(ProviderInstallationGate.layer)),
);

it.effect("ProviderSessionManagerV2 releases sessions when their provider instance retires", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const eventStreamsEnded = yield* Queue.unbounded<ProviderSessionId>();
    const retired = yield* Deferred.make<void>();
    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-retired");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
      assert.isTrue(yield* manager.isLive(providerSessionId));

      yield* Deferred.succeed(retired, undefined);

      assert.equal(yield* Queue.take(eventStreamsEnded), providerSessionId);
      assert.isFalse(yield* manager.isLive(providerSessionId));
      assert.equal((yield* Ref.get(state)).closeCount, 1);
    });

    yield* effect.pipe(
      Effect.provide(layerTest({ state, idleTimeoutMs: 60_000, eventStreamsEnded, retired })),
    );
  }),
);

it.effect.each([false, true])(
  "a superseded adapter's session finishes its turn, then the next turn reopens (dev server listening: %s)",
  (listening) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const superseded = yield* Deferred.make<void>();
      const eventStreamsEnded = yield* Queue.unbounded<ProviderSessionId>();
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-provider-session-manager-superseded");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        const input = { threadId, providerSessionId, modelSelection, runtimePolicy };
        const runtime = yield* manager.open(input);
        const providerThread = makeProviderThread({
          idAllocator,
          threadId,
          providerSessionId,
          now,
        });
        yield* runtime.resumeThread({ providerThread });
        yield* manager.holdForTurnStart(
          { providerSessionId, providerThreadId: providerThread.id, runOrdinal: 1 },
          Effect.gen(function* () {
            yield* Deferred.succeed(superseded, undefined);
            assert.isTrue(yield* manager.isLive(providerSessionId));
          }),
        );
        if (!listening) {
          assert.equal(yield* Queue.take(eventStreamsEnded), providerSessionId);
          assert.isFalse(yield* manager.isLive(providerSessionId));
        }
        // A listening dev server pins the session, but the next turn still opens on the new catalog.
        assert.notStrictEqual(yield* manager.open(input), runtime);
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60_000,
            eventStreamsEnded,
            superseded,
            ...(listening && {
              portDiscoveryLayer: PortScanner.layerTestWith({
                hasAgentServerForThreads: () => Effect.succeed(true),
              }),
            }),
          }),
        ),
      );
    }),
);

const NO_MAC = "00:00:00:00:00:00";
it.effect.each<{
  readonly outcome: string;
  readonly address: string | undefined;
  /** Hardware address by IP address of the interfaces that are up after the change. */
  readonly up?: Readonly<Record<string, string>>;
  readonly reopens?: boolean;
  readonly shared?: boolean;
  readonly listening?: boolean;
  readonly unmarked?: boolean;
  readonly wakingUp?: boolean;
  readonly working?: boolean;
  readonly hidden?: boolean;
}>([
  { outcome: "reopens an idle session", address: "192.168.7.5", reopens: true },
  {
    outcome: "reopens an idle session behind a new VPN",
    address: "10.9.0.2",
    up: { "10.0.1.2": "aa:00:00:00:00:01", "10.9.0.2": NO_MAC },
    reopens: true,
  },
  {
    outcome: "keeps a session whose network is still up",
    address: "10.0.1.3",
    up: { "10.0.1.2": "aa:00:00:00:00:01", "10.0.1.3": "aa:00:00:00:00:02" },
  },
  { outcome: "keeps a session with a dev server", address: "192.168.7.5", listening: true },
  { outcome: "keeps a session not marked for this", address: "192.168.7.5", unmarked: true },
  { outcome: "keeps a session while offline", address: undefined },
  { outcome: "keeps a session in a sandbox", address: "192.168.7.5", hidden: true },
  { outcome: "keeps a session that just woke up", address: "192.168.7.5", wakingUp: true },
  {
    outcome: "keeps a shared thread that still works",
    address: "192.168.7.5",
    shared: true,
    working: true,
  },
  { outcome: "unloads its own thread from a shared one", address: "192.168.7.5", shared: true },
])("after a network change the next turn $outcome", (row) =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const address = yield* Ref.make<string | undefined>("10.0.1.2");
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const providerSessionId = idAllocator.derive.providerSession({
        providerInstanceId: modelSelection.instanceId,
      });
      const start = Effect.fnUntraced(function* (nativeThreadId: string) {
        const threadId = ThreadId.make(`thread-provider-session-manager-${nativeThreadId}`);
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        const open = manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        const runtime = yield* open;
        const providerThread = makeProviderThread({
          idAllocator,
          threadId,
          providerSessionId,
          now,
          nativeThreadId,
        });
        yield* runtime.resumeThread({ providerThread });
        return { open, runtime, providerThread };
      });
      const idle = yield* start("idle");
      const nextTurns = Effect.gen(function* () {
        if (!row.reopens) assert.strictEqual(yield* idle.open, idle.runtime);
        yield* Ref.set(address, row.address);
        assert.equal((yield* idle.open) !== idle.runtime, row.reopens === true);
      });
      if (row.shared) {
        const busy = yield* start("busy");
        yield* manager.holdForTurnStart(
          { providerSessionId, providerThreadId: busy.providerThread.id, runOrdinal: 1 },
          nextTurns,
        );
      } else {
        yield* nextTurns;
      }
      const { unloadedNativeThreadIds } = yield* Ref.get(state);
      assert.deepEqual(unloadedNativeThreadIds, row.shared && !row.working ? ["idle"] : []);
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60_000,
          ...(!row.shared && { capabilities: ExclusiveCapabilities }),
          runtime: {
            ...(!row.unmarked && { releaseOnNetworkChange: Effect.succeed(!row.wakingUp) }),
            ...(row.working && { hasPendingBackgroundWorkForThread: () => Effect.succeed(true) }),
          },
          portDiscoveryLayer: PortScanner.layerTestWith({
            hasAgentServerForThreads: () => Effect.succeed(row.listening === true),
          }),
        }),
      ),
      Effect.provideService(HostProcess.InternetAddress, Ref.get(address)),
      Effect.provideService(HostProcess.NetworkInterfaces, () => {
        if (row.hidden) throw new Error("Unknown system error 97");
        return {
          up: Object.entries(row.up ?? { [row.address ?? ""]: "aa:00:00:00:00:03" }).map(
            ([ip, mac]) => ({
              address: ip,
              mac,
              netmask: "255.255.255.0",
              family: "IPv4" as const,
              internal: false,
              cidr: null,
            }),
          ),
        };
      }),
    );
  }),
);

it.effect(
  "a replaced program reopens a shared session unless another thread is starting on it",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const replaced = yield* Ref.make(false);
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        const open = Effect.fnUntraced(function* (name: string) {
          const threadId = ThreadId.make(`thread-provider-session-manager-${name}`);
          yield* eventSink.write({
            events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
          });
          return manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        });
        const openFirst = Effect.scoped(yield* open("first"));
        const openSecond = yield* open("second");
        const original = yield* openFirst;
        yield* Ref.set(replaced, true);
        const reopened = yield* openFirst;
        assert.notStrictEqual(reopened, original);
        yield* Ref.set(replaced, false);
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* openSecond, reopened);
          yield* Ref.set(replaced, true);
          assert.strictEqual(yield* openFirst, reopened);
        }).pipe(Effect.scoped);
        // The second thread's start ended without a turn.
        assert.notStrictEqual(yield* openFirst, reopened);
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60_000,
            runtime: { programReplaced: Ref.get(replaced) },
          }),
        ),
      );
    }),
);

it.effect("ProviderSessionManagerV2 opens a duplicate session only once", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const openStartedCount = yield* Ref.make(0);
    const firstOpenStarted = yield* Deferred.make<void>();
    const releaseOpen = yield* Deferred.make<void>();
    const beforeOpen = () =>
      Ref.updateAndGet(openStartedCount, (count) => count + 1).pipe(
        Effect.tap(() => Deferred.succeed(firstOpenStarted, undefined)),
        Effect.andThen(Deferred.await(releaseOpen)),
      );

    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-single-flight");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      const open = manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });

      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      const firstFiber = yield* open.pipe(Effect.forkScoped);
      yield* Deferred.await(firstOpenStarted);
      const secondFiber = yield* open.pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.equal(yield* Ref.get(openStartedCount), 1);

      yield* Deferred.succeed(releaseOpen, undefined);
      const [firstRuntime, secondRuntime] = yield* Effect.all([
        Fiber.join(firstFiber),
        Fiber.join(secondFiber),
      ]);
      assert.strictEqual(firstRuntime, secondRuntime);
      assert.equal((yield* Ref.get(state)).openCount, 1);
    });

    yield* effect.pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60_000,
          beforeOpen,
        }),
      ),
    );
  }),
);

it.effect("ProviderSessionManagerV2 cleans up an open interrupted mid-handshake", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const mcpConfigs = yield* Ref.make<
      ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
    >([]);
    const handshakeStarted = yield* Deferred.make<void>();
    const holdHandshake = yield* Ref.make(true);
    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-interrupted-open");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });

      const opening = yield* manager
        .open({ threadId, providerSessionId, modelSelection, runtimePolicy })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(handshakeStarted);
      const issued = (yield* Ref.get(mcpConfigs)).at(-1);
      const token = issued?.authorizationHeader.replace(/^Bearer\s+/, "");
      assert.isDefined(token);
      assert.isDefined(yield* registry.resolve(token!));

      yield* Fiber.interrupt(opening);

      assert.equal((yield* Ref.get(state)).closeCount, 1);
      assert.isUndefined(yield* registry.resolve(token!));
      assert.isUndefined(yield* mcpSessions.read(threadId));
      assert.isTrue(Option.isNone(yield* manager.get(providerSessionId)));

      yield* Ref.set(holdHandshake, false);
      yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
      const replacement = (yield* Ref.get(mcpConfigs)).at(-1);
      const replacementToken = replacement?.authorizationHeader.replace(/^Bearer\s+/, "");
      assert.isDefined(replacementToken);
      assert.notEqual(replacementToken, token);
      const projection = yield* projectionStore.getThreadProjection(threadId);
      assert.equal(projection.providerSessions.at(-1)?.status, "ready");

      yield* manager.close(providerSessionId);
      assert.isUndefined(yield* registry.resolve(replacementToken!));
    });

    yield* effect.pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60_000,
          mcpConfigs,
          beforeOpen: () =>
            Ref.get(holdHandshake).pipe(
              Effect.flatMap((hold) =>
                hold
                  ? Deferred.succeed(handshakeStarted, undefined).pipe(Effect.andThen(Effect.never))
                  : Effect.void,
              ),
            ),
          spawnBeforeOpen: true,
        }),
      ),
    );
  }),
);

// regression: #15571 an interrupted session start did not clean up
it.effect(
  "ProviderSessionManagerV2 keeps a shared session a sibling is busy on when releasing",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const now = yield* DateTime.now;
        const stopping = ThreadId.make("thread-provider-session-manager-release-stopping");
        const sibling = ThreadId.make("thread-provider-session-manager-release-sibling");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator, threadId: stopping, now }),
            yield* makeThreadCreatedEvent({ idAllocator, threadId: sibling, now }),
          ],
        });
        const runtime = yield* manager.open({
          threadId: stopping,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* manager.open({
          threadId: sibling,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const providerThreadOf = (threadId: ThreadId) =>
          makeProviderThread({
            idAllocator,
            threadId,
            providerSessionId,
            now,
            nativeThreadId: `native-${threadId}`,
          });
        const runId = idAllocator.derive.run({ threadId: sibling, ordinal: 1 });
        yield* runtime.startTurn({
          appThread: (yield* projectionStore.getThreadProjection(sibling)).thread,
          threadId: sibling,
          runId,
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: idAllocator.derive.runAttempt({ runId, attemptOrdinal: 1 }),
          rootNodeId: idAllocator.derive.rootNode({ runId }),
          providerThread: providerThreadOf(sibling),
          message: {
            createdBy: "user",
            creationSource: "web",
            messageId: yield* idAllocator.allocate.message({ threadId: sibling, ordinal: 1 }),
            text: "turn",
            attachments: [],
          },
          modelSelection,
          runtimePolicy,
        });
        const release = (own: ThreadId) =>
          manager.releaseUnlessBusy({
            providerSessionId,
            ownProviderThreadIds: [providerThreadOf(own).id],
            throughRunOrdinal: 1,
            reason: "manual_shutdown",
          });

        assert.isFalse(yield* release(stopping));
        assert.isTrue(yield* manager.isLive(providerSessionId));
        assert.isTrue(yield* release(sibling));
        assert.isFalse(yield* manager.isLive(providerSessionId));

        // A turn that starts on a runtime released meanwhile fails instead of running on it.
        const startOnReleasedRuntime = Effect.gen(function* () {
          const lateRunId = idAllocator.derive.run({ threadId: stopping, ordinal: 1 });
          return yield* Effect.flip(
            runtime.startTurn({
              appThread: (yield* projectionStore.getThreadProjection(stopping)).thread,
              threadId: stopping,
              runId: lateRunId,
              runOrdinal: 1,
              providerTurnOrdinal: 1,
              attemptId: idAllocator.derive.runAttempt({ runId: lateRunId, attemptOrdinal: 1 }),
              rootNodeId: idAllocator.derive.rootNode({ runId: lateRunId }),
              providerThread: providerThreadOf(stopping),
              message: {
                createdBy: "user",
                creationSource: "web",
                messageId: yield* idAllocator.allocate.message({ threadId: stopping, ordinal: 1 }),
                text: "turn",
                attachments: [],
              },
              modelSelection,
              runtimePolicy,
            }),
          );
        });
        assert.equal((yield* startOnReleasedRuntime)._tag, "ProviderAdapterTurnStartError");

        // Nor may it leave its turn busy on a replacement opened under the same id.
        yield* manager.open({
          threadId: sibling,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        assert.equal((yield* startOnReleasedRuntime)._tag, "ProviderAdapterTurnStartError");
        assert.isTrue(yield* release(sibling));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60 * 60_000 })));
    }),
);

it.effect.each([
  { startMs: 500, expiresDuringAttach: false },
  { startMs: 900, expiresDuringAttach: true },
])(
  "ProviderSessionManagerV2 keeps a shared session live while a second thread attaches at $startMs ms",
  ({ startMs }) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const armed = yield* Ref.make(false);
      const paused = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const first = ThreadId.make("thread-provider-session-manager-attach-idle-a");
        const second = ThreadId.make("thread-provider-session-manager-attach-idle-b");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator, threadId: first, now }),
            yield* makeThreadCreatedEvent({ idAllocator, threadId: second, now }),
          ],
        });
        const runtime = yield* manager.open({
          threadId: first,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* TestClock.adjust(startMs);
        yield* Ref.set(armed, true);
        const opening = yield* manager
          .open({ threadId: second, providerSessionId, modelSelection, runtimePolicy })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Deferred.await(paused);
        yield* TestClock.adjust(200);
        assert.isTrue(yield* manager.isLive(providerSessionId));
        yield* Deferred.succeed(resume, undefined);
        assert.strictEqual(yield* Fiber.join(opening), runtime);
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }).pipe(
        Effect.provide(
          layerTest({ state, idleTimeoutMs: 1_000, pauseAttachWrite: { armed, paused, resume } }),
        ),
      );
    }),
);

it.effect.each([
  { resume: "native resume", supportsNativeResume: true, minutes: 2 },
  { resume: "native resume and a viewer", supportsNativeResume: true, viewed: true, minutes: 8 },
  {
    resume: "native resume, its own process and a viewer",
    supportsNativeResume: true,
    shared: false,
    viewed: true,
    minutes: 8,
  },
  { resume: "no native resume", supportsNativeResume: false, minutes: 30 },
  {
    resume: "turn resume but no restart resume",
    supportsNativeResume: true,
    canResumeAfterRestart: false,
    minutes: 30,
  },
  {
    resume: "restart resume and its own idle timeout",
    supportsNativeResume: true,
    canResumeAfterRestart: true,
    runtimeIdleTimeoutMs: 30 * 60_000,
    minutes: 30,
  },
])(
  "ProviderSessionManagerV2 releases an idle session with $resume after $minutes minutes",
  ({
    supportsNativeResume,
    canResumeAfterRestart,
    runtimeIdleTimeoutMs,
    shared = true,
    viewed,
    minutes,
  }) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const capabilities = {
        ...CodexCapabilities,
        sessions: {
          ...CodexCapabilities.sessions,
          supportsMultipleProviderThreadsPerSession: shared,
        },
        turns: { ...CodexCapabilities.turns, supportsNativeResume },
      };
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const threadId = ThreadId.make("thread-default-idle-timeout");
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator, threadId, now: yield* DateTime.now }),
          ],
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        if (viewed) {
          yield* (yield* ThreadViewers.ThreadViewers).view(threadId);
          const thread = { idAllocator, threadId, providerSessionId, now: yield* DateTime.now };
          const previous = makeProviderThread({ ...thread, nativeThreadId: "before-clear" });
          yield* runtime.resumeThread({ providerThread: previous });
          yield* manager.holdForTurnStart(
            { providerSessionId, providerThreadId: previous.id, runOrdinal: 1 },
            Effect.void,
          );
          yield* runtime.resumeThread({ providerThread: makeProviderThread(thread) });
        }
        yield* TestClock.adjust(minutes * 60_000 - 1_000);
        assert.isTrue(yield* manager.isLive(providerSessionId));
        // A settlement sweep must not renew the session's idle timer.
        assert.isTrue(
          Option.isSome(yield* manager.get(providerSessionId, { touchActivity: false })),
        );
        if (viewed) {
          assert.deepEqual(
            (yield* Ref.get(state)).unloadedNativeThreadIds,
            shared ? ["before-clear"] : [],
          );
        }
        yield* TestClock.adjust("1 second");
        assert.isFalse(yield* manager.isLive(providerSessionId));
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            capabilities,
            ...(canResumeAfterRestart === undefined ? {} : { canResumeAfterRestart }),
            ...(runtimeIdleTimeoutMs === undefined ? {} : { runtimeIdleTimeoutMs }),
          }),
        ),
      );
    }),
);

it.effect.each(["completed", "stalled"] as const)(
  "ProviderSessionManagerV2 defers idle release for a background compaction up to the pin limit (%s)",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-background-compaction");
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const providerThread = makeProviderThread({
          idAllocator,
          threadId,
          providerSessionId,
          now,
        });
        const preparing = yield* runtime.prepareCompaction!({
          providerThread,
          modelSelection,
        }).pipe(Effect.scoped, Effect.forkChild);

        yield* Deferred.await(started);
        yield* TestClock.adjust("2 minutes");
        assert.isTrue(yield* manager.isLive(providerSessionId));
        if (outcome === "completed") {
          yield* Deferred.succeed(finish, undefined);
          const prepared = yield* Fiber.join(preparing);
          // A ready copy is lost with its session, so the pin holds until the copy is discarded.
          yield* TestClock.adjust("2 minutes");
          assert.isTrue(yield* manager.isLive(providerSessionId));
          yield* runtime.discardPreparedCompaction!(prepared!);
        }
        yield* TestClock.adjust(outcome === "stalled" ? "4 minutes" : "2 minutes");
        assert.isFalse(yield* manager.isLive(providerSessionId));
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            capabilities: ExclusiveCapabilities,
            maxIdlePinMs: 4 * 60_000,
            prepareCompaction: () =>
              Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(finish)),
                Effect.as({
                  nativeThreadId: "copy",
                  sourceNativeThreadId: "native-thread",
                  cutPoint: "cut",
                }),
              ),
          }),
        ),
      );
    }),
);

it.effect.each(["completed", "interrupted"] as const)(
  "ProviderSessionManagerV2 keeps a session while its baseline waits, then releases it (%s)",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-turn-start-waits-on-baseline");
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        const providerThread = makeProviderThread({
          idAllocator,
          threadId,
          providerSessionId,
          now,
          nativeThreadId: `native-${threadId}`,
        });
        const baselineDone = yield* Deferred.make<void>();
        const baselineStarted = yield* Deferred.make<void>();
        const waiting = yield* manager
          .holdForTurnStart(
            { providerSessionId, providerThreadId: providerThread.id, runOrdinal: 1 },
            Deferred.succeed(baselineStarted, undefined).pipe(
              Effect.andThen(Deferred.await(baselineDone)),
            ),
          )
          .pipe(Effect.forkChild);

        yield* Deferred.await(baselineStarted);
        yield* TestClock.adjust("5 seconds");
        assert.isTrue(yield* manager.isLive(providerSessionId));

        if (outcome === "interrupted") yield* Fiber.interrupt(waiting);
        else {
          yield* Deferred.succeed(baselineDone, undefined);
          yield* Fiber.join(waiting);
        }
        yield* TestClock.adjust("2 seconds");
        assert.isFalse(yield* manager.isLive(providerSessionId));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 1_000 })));
    }),
);
it.effect("ProviderSessionManagerV2 interrupts event subscriptions on server shutdown", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-shutdown-subscription");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      const runtime = yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      const bufferedSubscription = yield* runtime.subscribeEvents!();
      const activeSubscription = yield* runtime.subscribeEvents!();
      const adapterQueue = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId));
      assert.isDefined(adapterQueue);
      yield* Queue.offer(adapterQueue!, {
        type: "provider_session.updated",
        driver: CODEX_DRIVER,
        providerSession: runtime.providerSession,
      });
      assert.isTrue(Option.isSome(yield* activeSubscription.events.pipe(Stream.runHead)));

      yield* manager.shutdown;

      const exit = yield* bufferedSubscription.events.pipe(Stream.runCollect, Effect.exit);
      assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
    });

    yield* effect.pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60_000 })));
  }),
);

it.effect("ProviderSessionManagerV2 drains subscribers when the provider stops", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const unloads = yield* Queue.unbounded<string>();
    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-provider-stop");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      const runtime = yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      const subscription = yield* runtime.subscribeEvents!();
      const collected = yield* subscription.events.pipe(Stream.runCollect, Effect.forkScoped);
      const adapterQueue = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId));
      assert.isDefined(adapterQueue);
      const providerThreadId = idAllocator.derive.providerThread({
        driver: CODEX_DRIVER,
        nativeThreadId: "provider-stop-thread",
      });
      const providerTurnId = idAllocator.derive.providerTurn({
        driver: CODEX_DRIVER,
        nativeTurnId: "provider-stop-turn",
      });
      yield* Queue.offer(adapterQueue!, {
        type: "turn.terminal",
        driver: CODEX_DRIVER,
        providerThreadId,
        providerTurnId,
        runOrdinal: 1,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      });
      yield* Queue.offer(adapterQueue!, {
        type: "provider_session.updated",
        driver: CODEX_DRIVER,
        providerSession: {
          ...runtime.providerSession,
          status: "stopped",
          updatedAt: now,
        },
      });
      yield* Queue.end(adapterQueue!);

      const events = Array.from(yield* Fiber.join(collected));
      assert.deepEqual(
        events.map((event) => event.type),
        ["turn.terminal", "provider_session.updated"],
      );
      assert.equal(yield* Queue.take(unloads), "close");
      assert.isTrue(Option.isNone(yield* manager.get(providerSessionId)));
      assert.equal((yield* Ref.get(state)).closeCount, 1);
    });

    yield* effect.pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60_000, unloads })));
  }),
);

it.effect(
  "ProviderSessionManagerV2 sweeps a released thread's cut-off tool calls once, not once per subscriber",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const sweeps: ToolCallSweepGate = {
        arrivals: yield* Queue.unbounded<ThreadId>(),
        gate: yield* Deferred.make<void>(),
      };
      const subscriberCount = 4;
      const effect = Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-provider-session-manager-release-sweep");
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              driver: CODEX_DRIVER,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator, threadId, providerSessionId, now }),
            },
          ],
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const consumers = yield* Effect.forEach(Array.from({ length: subscriberCount }), () =>
          runtime.subscribeEvents!().pipe(
            Effect.flatMap((subscription) =>
              subscription.events.pipe(Stream.runDrain, Effect.exit, Effect.forkScoped),
            ),
          ),
        );
        const adapterQueue = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId));
        assert.isDefined(adapterQueue);
        yield* Queue.offer(adapterQueue!, {
          type: "provider_session.updated",
          driver: CODEX_DRIVER,
          providerSession: { ...runtime.providerSession, status: "stopped", updatedAt: now },
        });
        yield* Queue.end(adapterQueue!);
        yield* Effect.forEach(consumers, Fiber.join, { discard: true });
        // Every subscriber has closed, so each post-drain sweep has been started.
        yield* Effect.yieldNow;

        // One sweep for the release records and one post-drain sweep for the single thread.
        const sweepsStarted = yield* Queue.size(sweeps.arrivals);
        yield* Deferred.succeed(sweeps.gate, undefined);
        assert.isAtMost(sweepsStarted, 2);
      });

      yield* effect.pipe(
        Effect.provide(layerTest({ state, idleTimeoutMs: 60_000, toolCallSweepGate: sweeps })),
      );
    }),
);

it.effect("a pull request watch started by the current run counts as a pending wake", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const mcpConfigs = yield* Ref.make<
      ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
    >([]);
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-watch-wake");
      const runId = idAllocator.derive.run({ threadId, ordinal: 1 });
      const threadCreated = yield* makeThreadCreatedEvent({ idAllocator, threadId, now });

      yield* eventSink.write({
        events: [
          threadCreated,
          {
            id: yield* idAllocator.allocate.event({ threadId }),
            type: "run.created",
            threadId,
            runId,
            nodeId: idAllocator.derive.rootNode({ runId }),
            driver: CODEX_DRIVER,
            occurredAt: now,
            payload: makeRun(threadId, runId, now, { status: "running" }),
          },
        ],
      });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      const captured = (yield* Ref.get(mcpConfigs))[0];
      assert.isDefined(captured);

      const later = DateTime.formatIso(DateTime.add(now, { seconds: 1 }));
      const watch: ThreadPullRequestWatch = {
        startedAt: later,
        headSha: "abc123",
        failedChecks: [],
        passed: false,
        passedChecks: [],
        checksPending: true,
        remarksThrough: later,
        remarkIds: [],
        conflicting: false,
        wakes: 0,
      };
      const hasPendingWakeWith = Effect.fnUntraced(function* (
        fields: Pick<ThreadPullRequestLink, "watch" | "endedWatch">,
      ) {
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId }),
              type: "thread.pull-request-synced",
              threadId,
              occurredAt: now,
              payload: {
                ...threadCreated.payload,
                pullRequests: [
                  {
                    host: "github.com",
                    repository: "pingdotgg/t3code",
                    number: 1,
                    url: "https://github.com/pingdotgg/t3code/pull/1",
                    source: "agent",
                    linkedAt: later,
                    snapshot: null,
                    stack: null,
                    ...fields,
                  },
                ],
              },
            },
          ],
        });
        return yield* captured!.hasPendingWake!;
      });

      assert.isFalse(yield* hasPendingWakeWith({}));
      assert.isFalse(yield* hasPendingWakeWith({ endedWatch: watch }));
      assert.isTrue(yield* hasPendingWakeWith({ watch }));
      // These can all stop waiting without news, which would leave a paused goal stuck.
      const { checksPending: _unread, ...unreadWatch } = watch;
      for (const silent of [
        { ...watch, checksPending: false },
        unreadWatch,
        { ...watch, checksAwaitedSince: later },
        { ...watch, passed: true, passedChecks: ["test"] },
      ]) {
        assert.isFalse(yield* hasPendingWakeWith({ watch: silent }));
      }
      const untilMerged = { watch: { ...unreadWatch, until: "merged" as const } };
      assert.isTrue(yield* hasPendingWakeWith(untilMerged));

      // The agent merged it itself: the read under way ends the watch without a wake.
      const { byThread } = yield* AgentPullRequestEnds.AgentPullRequestEnds;
      const merged = (number: number) =>
        new Map([["merge", { named: new Set([number]), succeeded: true }]]);
      byThread.set(threadId, merged(1));
      assert.isFalse(yield* hasPendingWakeWith(untilMerged));
      byThread.set(threadId, merged(2));
      assert.isTrue(yield* hasPendingWakeWith(untilMerged));
      byThread.delete(threadId);

      const earlier = DateTime.formatIso(DateTime.subtract(now, { minutes: 1 }));
      const olderWatch = { ...watch, startedAt: earlier };
      assert.isFalse(yield* hasPendingWakeWith({ watch: olderWatch }));
      assert.isTrue(yield* hasPendingWakeWith({ watch: { ...olderWatch, requestedAt: later } }));

      // A goal woken by its own watch waits for it again in the next run.
      yield* eventSink.write({
        events: [
          {
            id: yield* idAllocator.allocate.event({ threadId }),
            type: "provider-thread.updated",
            threadId,
            driver: CODEX_DRIVER,
            occurredAt: now,
            payload: {
              ...makeProviderThread({ idAllocator, threadId, providerSessionId, now }),
              goal: { objective: "Land the PR", status: "active", startedAt: earlier },
            },
          },
        ],
      });
      assert.isTrue(yield* hasPendingWakeWith({ watch: olderWatch }));
    }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 1_000, mcpConfigs })));
  }),
);

it.effect(
  "ProviderSessionManagerV2 issues MCP credentials before opening and revokes them on close",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const mcpConfigs = yield* Ref.make<
        ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
      >([]);
      const effect = Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const registry = yield* McpSessionRegistry.McpSessionRegistry;
        const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-provider-session-manager-mcp");
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });

        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });

        const captured = (yield* Ref.get(mcpConfigs))[0];
        assert.isDefined(captured);
        assert.equal(captured?.threadId, threadId);
        assert.equal(captured?.providerInstanceId, modelSelection.instanceId);
        assert.equal(captured?.endpoint, "http://127.0.0.1:43123/mcp");
        const token = captured?.authorizationHeader.replace(/^Bearer\s+/, "");
        assert.isDefined(token);
        const resolved = yield* registry.resolve(token!);
        assert.equal(resolved?.thread.threadId, threadId);
        assert.deepEqual(
          resolved?.capabilities,
          new Set(["preview", "orchestration", "worktree", "pull-requests", "issues"]),
        );

        assert.isFalse(yield* captured!.hasPendingWake!);

        const runId = idAllocator.derive.run({ threadId, ordinal: 1 });
        const nodeId = idAllocator.derive.rootNode({ runId });
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId }),
              type: "run.created",
              threadId,
              runId,
              nodeId,
              driver: CODEX_DRIVER,
              occurredAt: now,
              payload: makeRun(threadId, runId, now, { status: "completed" }),
            },
            {
              id: yield* idAllocator.allocate.event({ threadId }),
              type: "subagent.updated",
              threadId,
              nodeId,
              providerInstanceId: modelSelection.instanceId,
              occurredAt: now,
              payload: {
                id: nodeId,
                threadId,
                runId,
                parentNodeId: nodeId,
                origin: "app_owned",
                createdBy: "agent",
                driver: CODEX_DRIVER,
                providerInstanceId: modelSelection.instanceId,
                providerThreadId: null,
                childThreadId: null,
                nativeTaskRef: null,
                prompt: "Delegated work",
                title: null,
                model: null,
                status: "running",
                result: null,
                startedAt: now,
                completedAt: null,
                updatedAt: now,
              },
            },
          ],
        });
        assert.isTrue(yield* captured!.hasPendingWake!);

        yield* manager.close(providerSessionId);
        assert.isUndefined(yield* mcpSessions.read(threadId));
        assert.isUndefined(yield* registry.resolve(token!));
      });

      yield* effect.pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 1_000,
            mcpConfigs,
          }),
        ),
      );
    }),
);

it.effect(
  "ProviderSessionManagerV2 withholds the preview capability when agent browser access is off",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const mcpConfigs = yield* Ref.make<
        ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
      >([]);
      const effect = Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const registry = yield* McpSessionRegistry.McpSessionRegistry;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-provider-session-manager-no-browser");
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });

        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });

        const captured = (yield* Ref.get(mcpConfigs))[0];
        assert.isDefined(captured);
        assert.equal(captured?.browserToolsAvailable, false);
        const token = captured?.authorizationHeader.replace(/^Bearer\s+/, "");
        const resolved = yield* registry.resolve(token!);
        assert.deepEqual(
          resolved?.capabilities,
          new Set(["orchestration", "worktree", "pull-requests", "issues"]),
        );

        yield* manager.close(providerSessionId);
      });

      yield* effect.pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 1_000,
            mcpConfigs,
            serverSettingsLayer: ServerSettings.layerTest({
              enableAgentBrowserAccess: false,
            }).pipe(Layer.orDie),
          }),
        ),
      );
    }),
);

it.effect("ProviderSessionManagerV2 honors a project browser-access opt-out", () =>
  Effect.gen(function* () {
    const captured = yield* runBrowserAccessScenario({
      enableAgentBrowserAccess: true,
      projectOverride: false,
    });
    assert.isDefined(captured);
    assert.equal(captured?.browserToolsAvailable, false);
  }),
);

it.effect("ProviderSessionManagerV2 terminal detach revokes the thread's MCP credential", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const mcpConfigs = yield* Ref.make<
      ReadonlyArray<McpProviderSession.McpProviderSessionConfig | undefined>
    >([]);
    const effect = Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-terminal-detach");
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });

      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
      const issued = (yield* Ref.get(mcpConfigs)).at(-1);
      const token = issued?.authorizationHeader.replace(/^Bearer\s+/, "");
      assert.isDefined(yield* registry.resolve(token!));

      yield* manager.detach({
        providerSessionId,
        threadId,
        detail: "Thread deleted.",
        revokeMcpCredential: true,
      });
      assert.isUndefined(yield* registry.resolve(token!));
      assert.isUndefined(yield* mcpSessions.read(threadId));
    });

    yield* effect.pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 1_000, mcpConfigs })));
  }),
);

it.effect("ProviderSessionManagerV2 delivers an answer the orchestrator already resolved", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const projectId = yield* idAllocator.allocate.project({
        fixtureName: "provider-session-manager-request-answer",
      });
      const threadId = yield* idAllocator.allocate.thread({
        fixtureName: "provider-session-manager-request-answer",
        projectId,
      });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      const request = yield* makePendingRuntimeRequestEvents({
        idAllocator,
        threadId,
        providerSessionId,
        providerThread: makeProviderThread({ idAllocator, threadId, providerSessionId, now }),
        now,
      });
      yield* eventSink.write({ events: request.events });
      const runtime = yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      // The orchestrator persists the resolution before the response effect runs.
      const pending = request.events.find((event) => event.type === "runtime-request.updated");
      assert.isDefined(pending);
      if (pending === undefined) return;
      yield* eventSink.write({
        events: [
          {
            ...pending,
            id: yield* idAllocator.allocate.event({ threadId, providerSessionId }),
            payload: {
              ...pending.payload,
              status: "resolved" as const,
              resolvedAt: now,
              decision: "accept" as const,
            },
          },
        ],
      });

      yield* runtime.respondToRuntimeRequest({ requestId: request.requestId, decision: "accept" });

      assert.deepEqual((yield* Ref.get(state)).respondedRequestIds, [request.requestId]);
    }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
  }),
);

it.effect.each(["old", "fresh"] as const)(
  "lifecycle checks a %s runless request after shared-session detach and rebind",
  (origin) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread:lifecycle-rebind");
        const otherThreadId = ThreadId.make("thread:lifecycle-other-root");
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({
          events: [
            { ...created, payload: { ...created.payload, lifecycleRevision: 0 } },
            yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherThreadId, now }),
          ],
        });
        const open = { threadId, providerSessionId, modelSelection, runtimePolicy };
        const oldRuntime = yield* manager.open(open);
        const otherRuntime = yield* manager.open({ ...open, threadId: otherThreadId });
        const oldRequest = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId,
          providerSessionId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId,
            providerSessionId,
            now,
          }),
          now,
        });
        const nativeThread = makeProviderThread({
          idAllocator: ids,
          threadId,
          providerSessionId,
          now,
        });
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: nativeThread,
            },
          ],
        });
        const queued = yield* Deferred.make<void>();
        const releaseCallback = yield* Deferred.make<void>();
        const adapterEvents = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId));
        assert.isDefined(adapterEvents);
        const emitRequest = Deferred.succeed(queued, undefined).pipe(
          Effect.andThen(Deferred.await(releaseCallback)),
          Effect.andThen(Queue.offerAll(adapterEvents!, oldRequest.providerEvents)),
        );
        const oldCallback = origin === "old" ? yield* emitRequest.pipe(Effect.forkScoped) : null;
        if (oldCallback !== null) yield* Deferred.await(queued);
        for (const lifecycleRevision of [1, 2]) {
          yield* sink.write({
            events: [
              {
                ...created,
                id: yield* ids.allocate.event({ threadId }),
                type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
                payload: {
                  ...created.payload,
                  lifecycleRevision,
                  archivedAt: lifecycleRevision === 1 ? now : null,
                },
              },
            ],
          });
        }
        yield* manager.detach({ providerSessionId, threadId, retirementRevision: 0 });
        const stale = yield* manager.open(open).pipe(Effect.flip);
        assert.equal(stale._tag, "ProviderSessionStaleBindingError");
        const nextSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
          incarnation: {
            threadId,
            sourceToken:
              (yield* (yield* ThreadLifecycleGuard.ThreadLifecycleGuard).resolveLifecycleSource(
                threadId,
              )).sourceToken,
          },
        });
        const unconfirmed = yield* manager
          .open({ ...open, providerSessionId: nextSessionId })
          .pipe(Effect.exit);
        assert.isTrue(
          Exit.isFailure(unconfirmed),
          "retirement needs a persisted succeeded receipt",
        );
        const retirementId = "effect:lifecycle-retirement";
        yield* outbox.enqueue([
          {
            id: retirementId,
            commandId: CommandId.make("command:lifecycle-retirement"),
            threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId,
              retirementRevision: 0,
              retirementSourceToken: ThreadLifecycleGuard.lifecycleSourceForPath([created.payload])
                .sourceToken,
            },
          },
        ]);
        assert.equal(
          (yield* manager.open({ ...open, providerSessionId: nextSessionId }).pipe(Effect.flip))
            ._tag,
          "ProviderSessionStaleBindingError",
        );
        yield* outbox.claimNext({ workerId: "retirement-worker" });
        assert.equal(
          (yield* manager.open({ ...open, providerSessionId: nextSessionId }).pipe(Effect.flip))
            ._tag,
          "ProviderSessionStaleBindingError",
        );
        assert.isTrue(
          yield* outbox.succeed({ effectId: retirementId, workerId: "retirement-worker" }),
        );
        const newRuntime = yield* manager.open({ ...open, providerSessionId: nextSessionId });
        assert.notStrictEqual(newRuntime, oldRuntime);
        assert.strictEqual(
          yield* manager.open({ ...open, providerSessionId: nextSessionId }),
          newRuntime,
        );
        const resumed = yield* newRuntime.resumeThread({
          providerThread: nativeThread,
          threadId,
          modelSelection,
          runtimePolicy,
        });
        assert.equal(resumed.id, nativeThread.id);
        assert.deepEqual(resumed.nativeThreadRef, nativeThread.nativeThreadRef);
        assert.deepEqual(resumed.nativeStorage, nativeThread.nativeStorage);
        const newRequest = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId,
          providerSessionId: nextSessionId,
          providerThread: { ...nativeThread, providerSessionId: nextSessionId },
          now,
        });
        const newEvents = (yield* Ref.get(state)).eventQueues.get(String(nextSessionId));
        assert.isDefined(newEvents);
        const callback =
          oldCallback ??
          (yield* Deferred.succeed(queued, undefined).pipe(
            Effect.andThen(Deferred.await(releaseCallback)),
            Effect.andThen(Queue.offerAll(newEvents!, newRequest.providerEvents)),
            Effect.forkScoped,
          ));
        yield* Deferred.await(queued);
        assert.isDefined(otherRuntime.subscribeEvents);
        if (otherRuntime.subscribeEvents === undefined) return;
        const drainRuntime = origin === "old" ? otherRuntime : newRuntime;
        assert.isDefined(drainRuntime.subscribeEvents);
        if (drainRuntime.subscribeEvents === undefined) return;
        const drain = yield* drainRuntime.subscribeEvents();
        yield* Deferred.succeed(releaseCallback, undefined);
        yield* Fiber.join(callback);
        // Another root's event acknowledges that the shared pump processed the old request.
        yield* Queue.offer(origin === "old" ? adapterEvents! : newEvents!, {
          type: "provider_session.updated",
          driver: CODEX_DRIVER,
          providerSession: drainRuntime.providerSession,
        });
        const received = yield* drain.events.pipe(Stream.runHead);
        assert.isTrue(Option.isSome(received));
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isTrue(yield* manager.isLive(providerSessionId));
        assert.equal(
          (yield* projections.getThreadRecords(threadId, ["runtimeRequests"])).runtimeRequests.find(
            (request) =>
              request.id === (origin === "old" ? oldRequest.requestId : newRequest.requestId),
          )?.status,
          origin === "old" ? undefined : "pending",
        );
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 1000 })));
    }),
);

it.effect.each(["released", "restart", "native-binding-only", "explicit-old-id"] as const)(
  "lifecycle persistent old native binding blocks reactivation after %s without a receipt",
  (origin) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make(`persistent-retirement:${origin}`);
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* sink.write({ events: [created] });
        if (origin === "released")
          yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        yield* sink.write({
          events: [
            ...(origin === "native-binding-only" || origin === "explicit-old-id"
              ? []
              : [
                  {
                    id: yield* ids.allocate.event({ threadId }),
                    type: "provider-session.attached" as const,
                    threadId,
                    occurredAt: now,
                    payload: {
                      ...makeProviderSession({ providerSessionId, now, cwd: process.cwd() }),
                      status: "stopped" as const,
                    },
                  },
                ]),
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
            },
          ],
        });
        if (origin === "released")
          yield* manager.release({ providerSessionId, reason: "manual_shutdown" });
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
        assert.equal(
          (yield* store.getThreadRecords(threadId, ["providerThreads"])).providerThreads[0]
            ?.providerSessionId,
          providerSessionId,
        );
        const activate = yield* Deferred.make<void>();
        const pending = yield* Deferred.await(activate).pipe(
          Effect.andThen(
            Effect.gen(function* () {
              const source = yield* guards.resolveLifecycleSource(threadId);
              return yield* manager.open({
                threadId,
                providerSessionId:
                  origin === "explicit-old-id"
                    ? providerSessionId
                    : ids.derive.providerSession({
                        providerInstanceId: modelSelection.instanceId,
                        incarnation: { threadId, sourceToken: source.sourceToken },
                      }),
                modelSelection,
                runtimePolicy,
              });
            }),
          ),
          Effect.exit,
          Effect.forkChild,
        );
        yield* sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: "thread.unarchived",
              payload: { ...created.payload, lifecycleRevision: 2 },
            },
          ],
        });
        if (origin === "explicit-old-id") {
          const source = yield* guards.resolveLifecycleSource(threadId);
          yield* sink.write({
            lifecycleGuard: source,
            events: [
              {
                id: yield* ids.allocate.event({ threadId }),
                type: "provider-thread.updated",
                threadId,
                occurredAt: now,
                payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
              },
            ],
          });
          assert.equal((yield* store.getProviderAttachmentSources(threadId))[0]?.sourceToken, null);
        }
        const opened = (yield* Ref.get(state)).openCount;
        yield* Deferred.succeed(activate, undefined);
        const result = yield* Fiber.join(pending);
        assert.equal(result._tag, "Failure");
        if (Exit.isFailure(result))
          assert.instanceOf(
            Cause.squash(result.cause),
            ProviderSessionManager.ProviderSessionStaleBindingError,
          );
        assert.equal((yield* Ref.get(state)).openCount, opened);
        assert.equal((yield* Ref.get(state)).resumeCount, 0);
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60000,
            ...(origin === "explicit-old-id" ? { capabilities: ExclusiveCapabilities } : {}),
          }),
        ),
      );
    }),
);

const prepareMissingEntryRetirement = Effect.fn("test.prepareMissingEntryRetirement")(function* (
  name: string,
) {
  const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const sink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
  const now = yield* DateTime.now;
  const threadId = ThreadId.make(`${name}:A`);
  const otherId = ThreadId.make(`${name}:B`);
  const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
  yield* sink.write({
    events: [created, yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now })],
  });
  const providerSessionId = ids.derive.providerSession({
    providerInstanceId: modelSelection.instanceId,
  });
  const runtime = yield* manager.open({
    threadId,
    providerSessionId,
    modelSelection,
    runtimePolicy,
  });
  const survivor = yield* manager.open({
    threadId: otherId,
    providerSessionId,
    modelSelection,
    runtimePolicy,
  });
  const source = yield* guards.resolveLifecycleSource(threadId);
  const native = makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now });
  yield* sink.write({
    lifecycleGuard: source,
    events: [
      {
        id: yield* ids.allocate.event({ threadId }),
        type: "provider-thread.updated",
        threadId,
        occurredAt: now,
        payload: native,
      },
    ],
  });
  yield* runtime.resumeThread({ threadId, providerThread: native });
  yield* sink.write({
    events: [
      {
        ...created,
        id: yield* ids.allocate.event({ threadId }),
        type: "thread.unarchived",
        payload: { ...created.payload, lifecycleRevision: 2 },
      },
    ],
  });
  return { threadId, otherId, providerSessionId, source, survivor, manager, ids, now };
});

it.effect.each([
  "none",
  "exact",
  "ordinary",
  "session",
  "thread",
  "revision",
  "source",
  "pending",
  "failed",
] as const)(
  "lifecycle missing entry accepts only an exact durable retirement receipt (%s)",
  (receipt) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const fixture = yield* prepareMissingEntryRetirement(`task6:r1:missing:${receipt}`);
        const { threadId, otherId, providerSessionId, source, survivor, manager, ids, now } =
          fixture;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        if (receipt !== "none") {
          const effectId = `task6:r1:receipt:${receipt}`;
          yield* outbox.enqueue([
            {
              id: effectId,
              commandId: CommandId.make(effectId),
              threadId: receipt === "thread" ? otherId : threadId,
              request: {
                type: "provider-session.detach",
                providerSessionId:
                  receipt === "session"
                    ? ProviderSessionId.make("task6:r1:other-session")
                    : providerSessionId,
                ...(receipt === "ordinary"
                  ? {}
                  : {
                      retirementRevision: receipt === "revision" ? 1 : source.lifecycleRevision,
                      retirementSourceToken:
                        receipt === "source" ? "wrong-source" : source.sourceToken,
                    }),
              },
            },
          ]);
          if (receipt === "exact")
            yield* Effect.gen(function* () {
              assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
            }).pipe(Effect.provide(layerRetirementWorker));
          else if (receipt !== "pending") {
            yield* outbox.claimNext({ workerId: "task6:r1:receipt" });
            if (receipt === "failed")
              yield* outbox.fail({
                effectId,
                workerId: "task6:r1:receipt",
                error: "Fixture retirement failure.",
              });
            else yield* outbox.succeed({ effectId, workerId: "task6:r1:receipt" });
          }
        }
        yield* Effect.gen(function* () {
          const restarted = yield* ProviderSessionManager.ProviderSessionManagerV2;
          assert.isFalse(yield* restarted.isLive(providerSessionId));
          for (const strict of [false, true]) {
            const result = yield* restarted
              .detach({
                threadId,
                providerSessionId,
                requireConfirmedDetach: true,
                ...(strict
                  ? {
                      retirementRevision: source.lifecycleRevision,
                      retirementSourceToken: source.sourceToken,
                    }
                  : {}),
              })
              .pipe(Effect.exit);
            assert.equal(result._tag, receipt === "exact" ? "Success" : "Failure");
            if (Exit.isFailure(result))
              assert.include(Cause.pretty(result.cause), "retirement_unconfirmed");
          }
          yield* restarted.detach({ threadId, providerSessionId });
        }).pipe(
          Effect.provide(
            Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
          ),
        );
        if (receipt === "ordinary") assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
        const before = (yield* Ref.get(state)).resumeCount;
        yield* survivor.resumeThread({
          threadId: otherId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: otherId,
            providerSessionId,
            now,
            nativeThreadId: "native-B",
          }),
        });
        assert.equal((yield* Ref.get(state)).resumeCount, before + 1);
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect.each(["missing", "confirmed"] as const)(
  "lifecycle legacy detach restart worker keeps %s retirement observable without stopping B",
  (receipt) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const { threadId, otherId, providerSessionId, source, survivor, manager, ids, now } =
          yield* prepareMissingEntryRetirement(`task6:r1:worker:${receipt}`);
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const sql = yield* SqlClient.SqlClient;
        if (receipt === "confirmed") {
          const effectId = "task6:r1:confirmed-retirement";
          yield* outbox.enqueue([
            {
              id: effectId,
              commandId: CommandId.make(effectId),
              threadId,
              request: {
                type: "provider-session.detach",
                providerSessionId,
                retirementRevision: source.lifecycleRevision,
                retirementSourceToken: source.sourceToken,
              },
            },
          ]);
          yield* Effect.gen(function* () {
            assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
          }).pipe(Effect.provide(layerRetirementWorker));
        }
        const commandId = CommandId.make(`task6:r1:legacy:${receipt}`);
        const effectId = `${commandId}:detach`;
        yield* sql`INSERT INTO orchestration_command_receipts
          (command_id, aggregate_kind, aggregate_id, command_type, accepted_at, result_sequence, status, error)
          VALUES (${commandId}, 'thread', ${threadId}, 'thread.archive', ${DateTime.formatIso(now)}, 0, 'accepted', NULL)`;
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId,
            threadId,
            request: { type: "provider-session.detach", providerSessionId },
          },
        ]);
        assert.isTrue(Option.isSome(yield* outbox.claimNext({ workerId: "task6:r1:lost-worker" })));
        assert.deepEqual(yield* outbox.reconcileAfterProcessLoss, { requeued: 1, cancelled: 0 });
        yield* Effect.gen(function* () {
          const restarted = yield* ProviderSessionManager.ProviderSessionManagerV2;
          const resources = yield* ThreadLifecycleResources.ThreadLifecycleResources;
          assert.isFalse(yield* restarted.isLive(providerSessionId));
          assert.equal(
            (yield* resources.assertCanCreate(threadId).pipe(Effect.result))._tag,
            "Failure",
          );
          yield* Effect.gen(function* () {
            assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
          }).pipe(Effect.provide(layerRetirementWorker));
          const settled = yield* outbox.get(effectId);
          assert.isTrue(Option.isSome(settled));
          if (Option.isSome(settled)) {
            assert.equal(settled.value.status, receipt === "confirmed" ? "succeeded" : "failed");
            assert.equal(settled.value.attemptCount, 2);
            if (receipt === "missing")
              assert.include(settled.value.lastError!, "retirement_unconfirmed");
          }
          yield* outbox.reconcileAfterProcessLoss;
          assert.deepEqual(
            yield* resources.getCleanupStatus(commandId),
            receipt === "confirmed"
              ? { pendingCount: 0, failedCount: 0 }
              : { pendingCount: 0, failedCount: 1 },
          );
          assert.equal(
            (yield* resources.assertCanCreate(threadId).pipe(Effect.result))._tag,
            receipt === "confirmed" ? "Success" : "Failure",
          );
        }).pipe(
          Effect.provide(
            Layer.merge(
              Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
              ThreadLifecycleResources.layer,
            ),
          ),
        );
        const before = (yield* Ref.get(state)).resumeCount;
        yield* survivor.resumeThread({
          threadId: otherId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: otherId,
            providerSessionId,
            now,
            nativeThreadId: "native-B",
          }),
        });
        assert.equal((yield* Ref.get(state)).resumeCount, before + 1);
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect.each(
  (["thread.archive", "thread.delete"] as const).flatMap((commandType) =>
    (["live", "released", "restart"] as const).flatMap((entry) =>
      [false, true].map((placeholder) => ({ commandType, entry, placeholder })),
    ),
  ),
)(
  "lifecycle legacy ordinary detach converges without native receipts ($commandType/$entry/placeholder=$placeholder)",
  ({ commandType, entry, placeholder }) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const bindings = yield* NativeSessionBindings.NativeSessionBindings;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* DateTime.now;
        const name = `task6:r2:ordinary:${commandType}:${entry}:${placeholder}`;
        const threadId = ThreadId.make(`${name}:A`);
        const otherId = ThreadId.make(`${name}:B`);
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({
          events: [
            created,
            yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now }),
          ],
        });
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        const survivorSessionId =
          entry === "released" ? ProviderSessionId.make(`${name}:survivor`) : providerSessionId;
        const survivor = yield* manager.open({
          threadId: otherId,
          providerSessionId: survivorSessionId,
          modelSelection,
          runtimePolicy,
        });
        if (placeholder)
          yield* sink.write({
            events: [
              {
                id: yield* ids.allocate.event({ threadId }),
                type: "provider-thread.updated",
                threadId,
                occurredAt: now,
                payload: {
                  ...makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
                  nativeThreadRef: null,
                },
              },
            ],
          });
        if (entry === "released")
          yield* manager.release({ providerSessionId, reason: "manual_shutdown" });
        assert.isEmpty(yield* store.getProviderAttachmentSources(threadId));
        assert.isTrue(
          (yield* bindings.listForThreads([threadId])).every(
            (binding) => binding.nativeId === null,
          ),
        );
        const commandId = CommandId.make(`${name}:command`);
        const effectId = `${commandId}:detach`;
        yield* sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: commandType === "thread.archive" ? "thread.archived" : "thread.deleted",
              payload: {
                ...created.payload,
                ...(commandType === "thread.archive" ? { archivedAt: now } : { deletedAt: now }),
                lifecycleRevision: 1,
              },
            },
          ],
        });
        yield* sql`INSERT INTO orchestration_command_receipts
          (command_id, aggregate_kind, aggregate_id, command_type, accepted_at, result_sequence, status, error)
          VALUES (${commandId}, 'thread', ${threadId}, ${commandType}, ${DateTime.formatIso(now)}, 0, 'accepted', NULL)`;
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId,
            threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId,
              revokeMcpCredential: true,
            },
          },
        ]);
        if (commandType === "thread.archive")
          yield* sink.write({
            events: [
              {
                ...created,
                id: yield* ids.allocate.event({ threadId }),
                type: "thread.unarchived",
                payload: { ...created.payload, lifecycleRevision: 2 },
              },
            ],
          });
        if (entry === "restart") {
          assert.isTrue(
            Option.isSome(yield* outbox.claimNext({ workerId: "task6:r2:lost-worker" })),
          );
          assert.deepEqual(yield* outbox.reconcileAfterProcessLoss, { requeued: 1, cancelled: 0 });
        }
        const closes = (yield* Ref.get(state)).closeCount;
        const drain = Effect.gen(function* () {
          const active = yield* ProviderSessionManager.ProviderSessionManagerV2;
          const resources = yield* ThreadLifecycleResources.ThreadLifecycleResources;
          assert.equal(yield* active.isLive(providerSessionId), entry === "live");
          assert.deepEqual(
            (yield* outbox.listLifecycleCleanup([threadId])).map((effect) => effect.id),
            [effectId],
          );
          assert.equal(
            (yield* resources.assertCanCreate(threadId).pipe(Effect.result))._tag,
            "Failure",
          );
          yield* Effect.gen(function* () {
            assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
          }).pipe(Effect.provide(layerRetirementWorker));
          const settled = yield* outbox.get(effectId);
          assert.isTrue(Option.isSome(settled));
          if (Option.isSome(settled)) {
            assert.equal(settled.value.status, "succeeded");
            assert.equal(settled.value.attemptCount, entry === "restart" ? 2 : 1);
          }
          assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
          assert.isEmpty(yield* outbox.listLifecycleCleanup([threadId]));
          assert.deepEqual(yield* resources.getCleanupStatus(commandId), {
            pendingCount: 0,
            failedCount: 0,
          });
          assert.equal(
            (yield* resources
              .withCreateCommit(threadId, Effect.succeed("created"))
              .pipe(Effect.result))._tag,
            commandType === "thread.archive" ? "Success" : "Failure",
          );
          if (entry !== "live") {
            const strict = yield* active
              .detach({
                threadId,
                providerSessionId,
                requireConfirmedDetach: true,
                retirementRevision: 0,
                retirementSourceToken: "explicit-native-source",
              })
              .pipe(Effect.exit);
            assert.equal(strict._tag, "Failure");
            if (Exit.isFailure(strict))
              assert.include(Cause.pretty(strict.cause), "retirement_unconfirmed");
          }
        });
        yield* entry === "restart"
          ? drain.pipe(
              Effect.provide(
                Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
              ),
            )
          : drain;
        const before = (yield* Ref.get(state)).resumeCount;
        yield* survivor.resumeThread({
          threadId: otherId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: otherId,
            providerSessionId: survivorSessionId,
            now,
            nativeThreadId: "native-B",
          }),
        });
        assert.equal((yield* Ref.get(state)).resumeCount, before + 1);
        assert.equal((yield* Ref.get(state)).closeCount, closes);
        assert.isTrue(yield* manager.isLive(survivorSessionId));
      }).pipe(
        Effect.provide(
          Layer.mergeAll(ThreadLifecycleResources.layer, NativeSessionBindings.layer).pipe(
            Layer.provideMerge(layerTest({ state, idleTimeoutMs: 60000 })),
          ),
        ),
      );
    }),
);

it.effect.each([
  "unknown-provenance",
  "unknown-session",
  "binding-only",
  "history-replaced",
  "legacy-history",
] as const)("lifecycle legacy detach restart rejects incomplete native evidence (%s)", (evidence) =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    yield* Effect.gen(function* () {
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const bindings = yield* NativeSessionBindings.NativeSessionBindings;
      const sql = yield* SqlClient.SqlClient;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make(`task6:r2:incomplete:${evidence}:A`);
      const otherId = ThreadId.make(`task6:r2:incomplete:${evidence}:B`);
      const providerSessionId = ids.derive.providerSession({
        providerInstanceId: modelSelection.instanceId,
      });
      const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
      yield* sink.write({
        events: [
          created,
          yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now }),
        ],
      });
      const survivor = yield* manager.open({
        threadId: otherId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      const native = makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now });
      const event = {
        id: yield* ids.allocate.event({ threadId }),
        type: "provider-thread.updated" as const,
        threadId,
        occurredAt: now,
        payload: {
          ...native,
          ...(evidence === "unknown-session" || evidence === "legacy-history"
            ? { providerSessionId: null }
            : {}),
        },
      };
      if (evidence === "binding-only") yield* bindings.applyProviderThread(event);
      else yield* sink.write({ events: [event] });
      if (evidence === "history-replaced" || evidence === "legacy-history")
        yield* sink.write({
          events: [
            {
              ...event,
              id: yield* ids.allocate.event({ threadId }),
              payload: { ...native, nativeThreadRef: null },
            },
          ],
        });
      if (evidence === "legacy-history") {
        // Legacy events predate the bindings table; replacing the current row loses no history.
        yield* sql`DELETE FROM orchestration_v2_native_session_bindings WHERE thread_id = ${threadId}`;
      }
      yield* sink.write({
        events: [
          {
            ...created,
            id: yield* ids.allocate.event({ threadId }),
            type: "thread.unarchived",
            payload: { ...created.payload, lifecycleRevision: 2 },
          },
        ],
      });
      const commandId = CommandId.make(`task6:r2:incomplete:${evidence}`);
      const effectId = `${commandId}:detach`;
      yield* sql`INSERT INTO orchestration_command_receipts
        (command_id, aggregate_kind, aggregate_id, command_type, accepted_at, result_sequence, status, error)
        VALUES (${commandId}, 'thread', ${threadId}, 'thread.archive', ${DateTime.formatIso(now)}, 0, 'accepted', NULL)`;
      yield* outbox.enqueue([
        {
          id: effectId,
          commandId,
          threadId,
          request: { type: "provider-session.detach", providerSessionId },
        },
      ]);
      yield* outbox.claimNext({ workerId: "task6:r2:lost-worker" });
      assert.deepEqual(yield* outbox.reconcileAfterProcessLoss, { requeued: 1, cancelled: 0 });
      yield* Effect.gen(function* () {
        const restarted = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const resources = yield* ThreadLifecycleResources.ThreadLifecycleResources;
        assert.isFalse(yield* restarted.isLive(providerSessionId));
        yield* Effect.gen(function* () {
          assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
        }).pipe(Effect.provide(layerRetirementWorker));
        const settled = yield* outbox.get(effectId);
        assert.isTrue(Option.isSome(settled));
        if (Option.isSome(settled)) {
          assert.equal(settled.value.status, "failed");
          assert.equal(settled.value.attemptCount, 2);
          assert.include(settled.value.lastError!, "retirement_unconfirmed");
        }
        assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
        assert.deepEqual(
          (yield* outbox.listLifecycleCleanup([threadId])).map((effect) => effect.id),
          [effectId],
        );
        assert.equal(
          (yield* resources.assertCanCreate(threadId).pipe(Effect.result))._tag,
          "Failure",
        );
      }).pipe(
        Effect.provide(
          Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
        ),
      );
      const before = (yield* Ref.get(state)).resumeCount;
      yield* survivor.resumeThread({
        threadId: otherId,
        providerThread: makeProviderThread({
          idAllocator: ids,
          threadId: otherId,
          providerSessionId,
          now,
          nativeThreadId: "native-B",
        }),
      });
      assert.equal((yield* Ref.get(state)).resumeCount, before + 1);
      assert.equal((yield* Ref.get(state)).closeCount, 0);
      assert.isTrue(yield* manager.isLive(providerSessionId));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(ThreadLifecycleResources.layer, NativeSessionBindings.layer).pipe(
          Layer.provideMerge(layerTest({ state, idleTimeoutMs: 60000 })),
        ),
      ),
    );
  }),
);

it.effect.each(["confirmed", "lost-running"] as const)(
  "lifecycle restart requires a durable exact retirement (%s)",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const events = yield* EventStore.EventStoreV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make(`restart-receipt:${outcome}:A`);
        const otherId = ThreadId.make(`restart-receipt:${outcome}:B`);
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({
          events: [
            created,
            yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now }),
          ],
        });
        const oldId = ids.derive.providerSession({ providerInstanceId: modelSelection.instanceId });
        const oldRuntime = yield* manager.open({
          threadId,
          providerSessionId: oldId,
          modelSelection,
          runtimePolicy,
        });
        const other = yield* manager.open({
          threadId: otherId,
          providerSessionId: oldId,
          modelSelection,
          runtimePolicy,
        });
        const old = yield* guards.resolveLifecycleSource(threadId);
        const native = {
          ...makeProviderThread({ idAllocator: ids, threadId, providerSessionId: oldId, now }),
          nativeStorage: { type: "resolved" as const, canonicalRoot: "/fixture/native" },
        };
        yield* sink.write({
          lifecycleGuard: old,
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: native,
            },
          ],
        });
        yield* oldRuntime.resumeThread({ threadId, providerThread: native });
        const captured = yield* events
          .read({ threadId, eventType: "provider-session.attached" })
          .pipe(Stream.runHead);
        assert.isTrue(Option.isSome(captured));
        if (Option.isSome(captured) && captured.value.event.type === "provider-session.attached")
          assert.deepEqual(captured.value.event.lifecycleSource, {
            lifecycleRevision: 0,
            sourceToken: old.sourceToken,
          });
        yield* sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: "thread.unarchived",
              payload: { ...created.payload, lifecycleRevision: 2 },
            },
          ],
        });
        const source = yield* guards.resolveLifecycleSource(threadId);
        const freshId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
          incarnation: { threadId, sourceToken: source.sourceToken },
        });
        // A command can replace the current binding before the new runtime opens.
        yield* sink.write({
          lifecycleGuard: source,
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: { ...native, providerSessionId: freshId },
            },
          ],
        });
        assert.deepEqual(yield* store.getProviderAttachmentSources(threadId), [
          { providerSessionId: oldId, lifecycleRevision: 0, sourceToken: old.sourceToken },
          { providerSessionId: freshId, lifecycleRevision: 2, sourceToken: source.sourceToken },
        ]);
        const effectId = `restart-retirement:${outcome}`;
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId: CommandId.make(effectId),
            threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId: oldId,
              retirementRevision: 0,
              retirementSourceToken: old.sourceToken,
            },
          },
        ]);
        if (outcome === "confirmed") {
          yield* Effect.gen(function* () {
            assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
          }).pipe(Effect.provide(layerRetirementWorker));
        } else {
          assert.isTrue(Option.isSome(yield* outbox.claimNext({ workerId: "lost-worker" })));
        }
        // A fresh manager has no old entry, but shares the persisted DB with the lost process.
        yield* Effect.gen(function* () {
          const restarted = yield* ProviderSessionManager.ProviderSessionManagerV2;
          assert.isFalse(yield* restarted.isLive(oldId));
          const recovered = yield* Effect.gen(function* () {
            return yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).reconcile(
              "startup",
            );
          }).pipe(
            Effect.provide(
              ProviderRuntimeRecoveryService.layer.pipe(Layer.provide(ServerSettings.layerTest())),
            ),
          );
          assert.equal(recovered.requeuedEffects, outcome === "lost-running" ? 1 : 0);
          const activate = { threadId, providerSessionId: freshId, modelSelection, runtimePolicy };
          assert.equal(
            (yield* restarted.open({ ...activate, providerSessionId: oldId }).pipe(Effect.flip))
              ._tag,
            "ProviderSessionStaleBindingError",
          );
          if (outcome === "lost-running") {
            assert.equal(
              (yield* restarted.open(activate).pipe(Effect.flip))._tag,
              "ProviderSessionStaleBindingError",
            );
            yield* Effect.gen(function* () {
              assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
            }).pipe(Effect.provide(layerRetirementWorker));
            assert.equal(
              (yield* restarted.open(activate).pipe(Effect.flip))._tag,
              "ProviderSessionStaleBindingError",
            );
            assert.equal((yield* Ref.get(state)).openCount, 1);
          } else {
            const fresh = yield* restarted.open(activate);
            const resumed = yield* fresh.resumeThread({ threadId, providerThread: native });
            assert.equal(resumed.id, native.id);
            assert.deepEqual(resumed.nativeThreadRef, native.nativeThreadRef);
            assert.deepEqual(resumed.nativeStorage, native.nativeStorage);
            assert.strictEqual(yield* restarted.open(activate), fresh);
            assert.equal((yield* Ref.get(state)).openCount, 2);
          }
          const receipt = yield* outbox.get(effectId);
          assert.isTrue(Option.isSome(receipt));
          if (Option.isSome(receipt)) {
            assert.equal(receipt.value.status, outcome === "confirmed" ? "succeeded" : "failed");
            assert.equal(receipt.value.attemptCount, outcome === "confirmed" ? 1 : 2);
          }
          yield* sql`UPDATE orchestration_v2_effect_outbox SET completed_at = '2000-01-01T00:00:00.000Z' WHERE effect_id = ${effectId}`;
          assert.equal(yield* outbox.pruneSettled, 0);
          assert.isTrue(Option.isSome(yield* outbox.get(effectId)));
          // Retirement/recovery of A never closes the old shared runtime serving B.
          yield* other.resumeThread({
            threadId: otherId,
            providerThread: makeProviderThread({
              idAllocator: ids,
              threadId: otherId,
              providerSessionId: oldId,
              now,
              nativeThreadId: "native-B",
            }),
          });
          assert.isTrue(yield* manager.isLive(oldId));
          assert.equal((yield* Ref.get(state)).closeCount, 0);
        }).pipe(
          Effect.provide(
            Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
          ),
        );
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect("lifecycle scope close timeout stays unconfirmed after archive and restore", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const scopeCloseReached = yield* Deferred.make<void>();
    const finishScopeClose = yield* Deferred.make<void>();
    const scopeClosed = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
      const threadId = ThreadId.make("close-timeout:A");
      const now = yield* DateTime.now;
      const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
      yield* sink.write({ events: [created] });
      const oldId = ids.derive.providerSession({ providerInstanceId: modelSelection.instanceId });
      yield* manager.open({ threadId, providerSessionId: oldId, modelSelection, runtimePolicy });
      const old = yield* guards.resolveLifecycleSource(threadId);
      yield* sink.write({
        lifecycleGuard: old,
        events: [
          {
            id: yield* ids.allocate.event({ threadId }),
            type: "provider-thread.updated",
            threadId,
            occurredAt: now,
            payload: makeProviderThread({
              idAllocator: ids,
              threadId,
              providerSessionId: oldId,
              now,
            }),
          },
        ],
      });
      const release = yield* manager
        .release({ providerSessionId: oldId, reason: "manual_shutdown" })
        .pipe(Effect.exit, Effect.forkScoped);
      yield* Deferred.await(scopeCloseReached);
      // Trigger the existing production close deadline; completion is observed through Fiber.join.
      yield* TestClock.adjust("30 seconds");
      const result = yield* Fiber.join(release);
      assert.isTrue(Exit.isFailure(result));
      if (Exit.isFailure(result))
        assert.instanceOf(
          Cause.squash(result.cause),
          ProviderSessionManager.ProviderSessionReleaseError,
        );
      assert.isFalse(yield* manager.isLive(oldId));
      assert.equal((yield* Ref.get(state)).closeCount, 0);
      assert.equal(
        (yield* store.getThreadRecords(threadId, ["providerSessions"])).providerSessions[0]?.status,
        "stopped",
      );
      assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
      for (const lifecycleRevision of [1, 2])
        yield* sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
              payload: {
                ...created.payload,
                lifecycleRevision,
                archivedAt: lifecycleRevision === 1 ? now : null,
              },
            },
          ],
        });
      const source = yield* guards.resolveLifecycleSource(threadId);
      const activate = {
        threadId,
        providerSessionId: ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
          incarnation: { threadId, sourceToken: source.sourceToken },
        }),
        modelSelection,
        runtimePolicy,
      };
      assert.equal(
        (yield* manager.open(activate).pipe(Effect.flip))._tag,
        "ProviderSessionStaleBindingError",
      );
      const effectId = "close-timeout-retirement";
      yield* outbox.enqueue([
        {
          id: effectId,
          commandId: CommandId.make(effectId),
          threadId,
          request: {
            type: "provider-session.detach",
            providerSessionId: oldId,
            retirementRevision: 0,
            retirementSourceToken: old.sourceToken,
          },
        },
      ]);
      yield* Effect.gen(function* () {
        assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
      }).pipe(Effect.provide(layerRetirementWorker));
      assert.equal((yield* outbox.attachmentRetirements(threadId))[0]?.status, "failed");
      assert.equal(
        (yield* manager.open(activate).pipe(Effect.flip))._tag,
        "ProviderSessionStaleBindingError",
      );
      yield* Deferred.succeed(finishScopeClose, undefined);
      yield* Deferred.await(scopeClosed);
      assert.equal((yield* Ref.get(state)).closeCount, 1);
      // Even a late ordinary scope close is not an exact lifecycle retirement receipt.
      assert.equal(
        (yield* manager.open(activate).pipe(Effect.flip))._tag,
        "ProviderSessionStaleBindingError",
      );
      assert.equal((yield* Ref.get(state)).openCount, 1);
    }).pipe(
      Effect.ensuring(Deferred.succeed(finishScopeClose, undefined)),
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60000,
          hangSessionScopeClose: true,
          scopeCloseReached,
          finishScopeClose,
          scopeClosed,
        }),
      ),
    );
  }),
);

it.effect.each(["session", "thread", "revision", "source", "ordinary"] as const)(
  "lifecycle rejects a persisted success receipt for the wrong %s",
  (mismatch) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make(`mismatched-receipt:${mismatch}`);
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({ events: [created] });
        const oldId = ids.derive.providerSession({ providerInstanceId: modelSelection.instanceId });
        yield* manager.open({ threadId, providerSessionId: oldId, modelSelection, runtimePolicy });
        const old = yield* guards.resolveLifecycleSource(threadId);
        yield* sink.write({
          lifecycleGuard: old,
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({
                idAllocator: ids,
                threadId,
                providerSessionId: oldId,
                now,
              }),
            },
          ],
        });
        yield* manager.release({ providerSessionId: oldId, reason: "manual_shutdown" });
        yield* sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: "thread.unarchived",
              payload: { ...created.payload, lifecycleRevision: 2 },
            },
          ],
        });
        const effectId = `mismatched-receipt:${mismatch}`;
        // Seed a historical receipt to verify every durable identity component independently.
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId: CommandId.make(effectId),
            threadId: mismatch === "thread" ? ThreadId.make("wrong-thread") : threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId:
                mismatch === "session" ? ProviderSessionId.make("wrong-session") : oldId,
              ...(mismatch === "ordinary"
                ? {}
                : {
                    retirementRevision: mismatch === "revision" ? 1 : 0,
                    retirementSourceToken: mismatch === "source" ? "wrong-source" : old.sourceToken,
                  }),
            },
          },
        ]);
        yield* outbox.claimNext({ workerId: "historical-worker" });
        assert.isTrue(yield* outbox.succeed({ effectId, workerId: "historical-worker" }));
        const source = yield* guards.resolveLifecycleSource(threadId);
        assert.equal(
          (yield* manager
            .open({
              threadId,
              providerSessionId: ids.derive.providerSession({
                providerInstanceId: modelSelection.instanceId,
                incarnation: { threadId, sourceToken: source.sourceToken },
              }),
              modelSelection,
              runtimePolicy,
            })
            .pipe(Effect.flip))._tag,
          "ProviderSessionStaleBindingError",
        );
        assert.equal((yield* Ref.get(state)).openCount, 1);
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect.each(["succeeded", "failed"] as const)(
  "lifecycle real effect executor and worker persist %s retirement before reactivation",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const beforeUnload =
        outcome === "failed" ? Effect.die("native retirement failed") : Effect.void;
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make(`worker-retirement:${outcome}`);
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({ events: [created] });
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
            },
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: "thread.unarchived",
              payload: { ...created.payload, lifecycleRevision: 2 },
            },
          ],
        });
        const effectId = `worker-retirement:${outcome}`;
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId: CommandId.make(effectId),
            threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId,
              retirementRevision: 0,
              retirementSourceToken: ThreadLifecycleGuard.lifecycleSourceForPath([created.payload])
                .sourceToken,
            },
          },
        ]);
        const source =
          yield* (yield* ThreadLifecycleGuard.ThreadLifecycleGuard).resolveLifecycleSource(
            threadId,
          );
        const activate = {
          threadId,
          providerSessionId: ids.derive.providerSession({
            providerInstanceId: modelSelection.instanceId,
            incarnation: { threadId, sourceToken: source.sourceToken },
          }),
          modelSelection,
          runtimePolicy,
        };
        assert.equal(
          (yield* manager.open(activate).pipe(Effect.flip))._tag,
          "ProviderSessionStaleBindingError",
        );
        yield* Effect.gen(function* () {
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          assert.equal(yield* worker.drain(), 1);
        }).pipe(Effect.provide(layerRetirementWorker));
        const receipt = yield* outbox.get(effectId);
        assert.isTrue(Option.isSome(receipt));
        if (Option.isSome(receipt)) assert.equal(receipt.value.status, outcome);
        if (outcome === "failed") {
          assert.equal(
            (yield* manager.open(activate).pipe(Effect.flip))._tag,
            "ProviderSessionStaleBindingError",
          );
          assert.equal((yield* Ref.get(state)).openCount, 1);
        } else {
          yield* manager.open(activate);
          assert.equal((yield* Ref.get(state)).openCount, 2);
        }
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000, beforeUnload })));
    }),
);

const prepareConfirmedSessionRetirement = Effect.fn("test.prepareConfirmedSessionRetirement")(
  function* (name: string) {
    const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const sink = yield* EventSink.EventSinkV2;
    const ids = yield* IdAllocator.IdAllocatorV2;
    const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const now = yield* DateTime.now;
    const threadId = ThreadId.make(name);
    const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
    yield* sink.write({ events: [created] });
    const providerSessionId = ids.derive.providerSession({
      providerInstanceId: modelSelection.instanceId,
    });
    const runtime = yield* manager.open({
      threadId,
      providerSessionId,
      modelSelection,
      runtimePolicy,
    });
    const source = yield* guards.resolveLifecycleSource(threadId);
    const native = makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now });
    yield* sink.write({
      lifecycleGuard: source,
      events: [
        {
          id: yield* ids.allocate.event({ threadId }),
          type: "provider-thread.updated",
          threadId,
          occurredAt: now,
          payload: native,
        },
      ],
    });
    yield* runtime.resumeThread({ threadId, providerThread: native });
    return {
      manager,
      sink,
      ids,
      guards,
      outbox,
      now,
      created,
      threadId,
      providerSessionId,
      source,
      retirement: {
        threadId,
        providerSessionId,
        retirementRevision: source.lifecycleRevision,
        retirementSourceToken: source.sourceToken,
      },
    };
  },
);

const persistConfirmedSessionRetirement = Effect.fn("test.persistConfirmedSessionRetirement")(
  function* (
    effectId: string,
    input: {
      readonly threadId: ThreadId;
      readonly providerSessionId: ProviderSessionId;
      readonly retirementRevision: number;
      readonly retirementSourceToken: string;
    },
  ) {
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const { threadId, ...request } = input;
    yield* outbox.enqueue([
      {
        id: effectId,
        commandId: CommandId.make(effectId),
        threadId,
        request: { type: "provider-session.detach", ...request },
      },
    ]);
    yield* Effect.gen(function* () {
      assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
    }).pipe(Effect.provide(layerRetirementWorker));
    const receipt = yield* outbox.get(effectId);
    assert.isTrue(Option.isSome(receipt));
    return Option.getOrThrow(receipt);
  },
);

it.effect(
  "lifecycle confirmed native client detach preserves exact exit after a manager restart",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const { manager, threadId, providerSessionId, source, outbox, retirement } =
          yield* prepareConfirmedSessionRetirement("confirmed-client-detach");
        yield* manager.detach({ threadId, providerSessionId, detail: "client-requested" });
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.equal((yield* Ref.get(state)).closeCount, 1);
        assert.isEmpty((yield* Ref.get(state)).unloadedNativeThreadIds);
        assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
        // The manager restarts before a lifecycle retirement has been enqueued.
        yield* Effect.gen(function* () {
          const restarted = yield* ProviderSessionManager.ProviderSessionManagerV2;
          yield* restarted.detach(retirement);
          const unrelated = yield* restarted
            .detach({ ...retirement, retirementSourceToken: "unrelated-source" })
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(unrelated));
          if (Exit.isFailure(unrelated))
            assert.include(Cause.pretty(unrelated.cause), "retirement_unconfirmed");
        }).pipe(
          Effect.provide(
            Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
          ),
        );
        const receipt = yield* persistConfirmedSessionRetirement(
          "confirmed-client-detach:retirement",
          retirement,
        );
        assert.equal(receipt.status, "succeeded", receipt.lastError ?? undefined);
        assert.deepEqual(
          (yield* outbox.attachmentRetirements(threadId)).map((receipt) => ({
            providerSessionId: receipt.providerSessionId,
            retirementRevision: receipt.retirementRevision,
            retirementSourceToken: receipt.retirementSourceToken,
            status: receipt.status,
          })),
          [
            {
              providerSessionId,
              retirementRevision: source.lifecycleRevision,
              retirementSourceToken: source.sourceToken,
              status: "succeeded",
            },
          ],
        );
        yield* Effect.gen(function* () {
          yield* (yield* ProviderSessionManager.ProviderSessionManagerV2).detach(retirement);
        }).pipe(
          Effect.provide(
            Layer.fresh(ProviderSessionManager.layerWithOptions({ idleTimeoutMs: 60000 })),
          ),
        );
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60000,
            capabilities: ExclusiveCapabilities,
            confirmsSessionRetirement: true,
          }),
        ),
      );
    }),
);

it.effect.each(["no-session-guarantee", "failed-close"] as const)(
  "lifecycle ordinary native detach cannot prove retirement after %s",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const { manager, threadId, providerSessionId, retirement } =
          yield* prepareConfirmedSessionRetirement(`ordinary-native-detach:${outcome}`);
        const detached = yield* manager
          .detach({ threadId, providerSessionId, detail: "client-requested" })
          .pipe(Effect.exit);
        assert.equal(detached._tag, outcome === "failed-close" ? "Failure" : "Success");
        assert.equal((yield* Ref.get(state)).closeCount, outcome === "failed-close" ? 0 : 1);
        assert.isFalse(yield* manager.isLive(providerSessionId));
        if (outcome === "failed-close") {
          const reopen = yield* manager
            .open({ threadId, providerSessionId, modelSelection, runtimePolicy })
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(reopen));
          if (Exit.isFailure(reopen))
            assert.include(Cause.pretty(reopen.cause), "retirement_unconfirmed");
        }
        const receipt = yield* persistConfirmedSessionRetirement(
          `ordinary-native-detach:${outcome}:retirement`,
          retirement,
        );
        assert.equal(receipt.status, "failed");
        assert.include(receipt.lastError!, "retirement_unconfirmed");
        assert.equal((yield* Ref.get(state)).openCount, 1);
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60000,
            capabilities: ExclusiveCapabilities,
            confirmsSessionRetirement: outcome === "failed-close",
            beforeScopeClose: () =>
              outcome === "failed-close" ? Effect.die("native close failed") : Effect.void,
          }),
        ),
      );
    }),
);

it.effect("lifecycle ordinary native exit retains only its immutable attachment source", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    yield* Effect.gen(function* () {
      const fixture = yield* prepareConfirmedSessionRetirement("ordinary-native-source");
      const {
        manager,
        sink,
        ids,
        guards,
        outbox,
        threadId,
        providerSessionId,
        created,
        retirement,
      } = fixture;
      const otherId = ThreadId.make("ordinary-native-source:other");
      yield* sink.write({
        events: [
          yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now: fixture.now }),
          {
            ...created,
            id: yield* ids.allocate.event({ threadId }),
            type: "thread.unarchived",
            payload: { ...created.payload, lifecycleRevision: 2 },
          },
        ],
      });
      const current = yield* guards.resolveLifecycleSource(threadId);
      yield* manager.detach({ threadId, providerSessionId, detail: "client-requested" });
      const mismatches = [
        { ...retirement, threadId: otherId },
        {
          ...retirement,
          providerSessionId: ProviderSessionId.make("ordinary-native-source:other"),
        },
        { ...retirement, retirementRevision: current.lifecycleRevision },
        { ...retirement, retirementSourceToken: current.sourceToken },
        {
          ...retirement,
          retirementRevision: current.lifecycleRevision,
          retirementSourceToken: current.sourceToken,
        },
      ];
      for (const mismatch of mismatches) {
        const result = yield* manager.detach(mismatch).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(result));
        if (Exit.isFailure(result))
          assert.include(Cause.pretty(result.cause), "retirement_unconfirmed");
      }
      // An ordinary succeeded outbox row still cannot authorize the restored source.
      const ordinaryId = "ordinary-native-source:ordinary";
      yield* outbox.enqueue([
        {
          id: ordinaryId,
          commandId: CommandId.make(ordinaryId),
          threadId,
          request: { type: "provider-session.detach", providerSessionId },
        },
      ]);
      yield* Effect.gen(function* () {
        assert.equal(yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain(), 1);
      }).pipe(Effect.provide(layerRetirementWorker));
      assert.equal(Option.getOrThrow(yield* outbox.get(ordinaryId)).status, "succeeded");
      assert.isEmpty(yield* outbox.attachmentRetirements(threadId));
      const activate = {
        threadId,
        providerSessionId: ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
          incarnation: { threadId, sourceToken: current.sourceToken },
        }),
        modelSelection,
        runtimePolicy,
      };
      const blocked = yield* manager.open(activate).pipe(Effect.flip);
      assert.equal(blocked._tag, "ProviderSessionStaleBindingError");
      assert.equal((yield* Ref.get(state)).openCount, 1);
      const receipt = yield* persistConfirmedSessionRetirement(
        "ordinary-native-source:exact",
        retirement,
      );
      assert.equal(receipt.status, "succeeded");
      yield* manager.open(activate);
      assert.equal((yield* Ref.get(state)).openCount, 2);
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60000,
          capabilities: ExclusiveCapabilities,
          confirmsSessionRetirement: true,
        }),
      ),
    );
  }),
);

it.effect(
  "lifecycle confirmed session blocks reopen until late close and clears old exit on reuse",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const closing = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
      const finishClose = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const { manager, threadId, providerSessionId, retirement } =
          yield* prepareConfirmedSessionRetirement("confirmed-session-reopen");
        const activate = { threadId, providerSessionId, modelSelection, runtimePolicy };
        const detach = yield* manager
          .detach({ threadId, providerSessionId, detail: "client-requested" })
          .pipe(Effect.exit, Effect.forkScoped);
        const closeFiber = yield* Deferred.await(closing);
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        for (const operation of [
          manager.open(activate).pipe(Effect.asVoid),
          manager.detach(retirement),
        ]) {
          const blocked = yield* operation.pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(blocked));
          if (Exit.isFailure(blocked))
            assert.include(Cause.pretty(blocked.cause), "retirement_unconfirmed");
        }
        assert.equal((yield* Ref.get(state)).openCount, 1);
        yield* TestClock.adjust("30 seconds");
        assert.isTrue(Exit.isFailure(yield* Fiber.join(detach)));
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.equal(
          (yield* manager.open(activate).pipe(Effect.flip))._tag,
          "ProviderSessionStaleBindingError",
        );
        assert.equal((yield* Ref.get(state)).openCount, 1);

        yield* Deferred.succeed(finishClose, undefined);
        // Join the actual close fiber, including the manager's proof callback, not just a finalizer signal.
        yield* Fiber.await(closeFiber);
        assert.equal((yield* Ref.get(state)).closeCount, 1);
        yield* manager.detach(retirement);
        yield* manager.open(activate);
        assert.equal((yield* Ref.get(state)).openCount, 2);
        assert.isTrue(
          Exit.isFailure(
            yield* manager
              .detach({ threadId, providerSessionId, detail: "client-requested" })
              .pipe(Effect.exit),
          ),
        );
        const receipt = yield* persistConfirmedSessionRetirement(
          "confirmed-session-reopen:failed-replacement",
          retirement,
        );
        assert.equal(receipt.status, "failed");
        assert.include(receipt.lastError!, "retirement_unconfirmed");
        assert.equal((yield* Ref.get(state)).closeCount, 1);
      }).pipe(
        Effect.ensuring(Deferred.succeed(finishClose, undefined)),
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60000,
            capabilities: ExclusiveCapabilities,
            confirmsSessionRetirement: true,
            beforeScopeClose: ({ generation }) =>
              generation === 1
                ? Effect.gen(function* () {
                    yield* Deferred.succeed(closing, yield* Effect.fiber);
                    yield* Deferred.await(finishClose);
                  })
                : Effect.die("replacement close failed"),
          }),
        ),
      );
    }),
);

it.effect("lifecycle confirmed session serializes retirement with an inflight raw reopen", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const opening = yield* Deferred.make<void>();
    const finishOpen = yield* Deferred.make<void>();
    const retirementCompleted = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      const { manager, threadId, providerSessionId, retirement } =
        yield* prepareConfirmedSessionRetirement("confirmed-inflight-reopen");
      yield* manager.detach({ threadId, providerSessionId, detail: "client-requested" });
      const reopened = yield* manager
        .open({ threadId, providerSessionId, modelSelection, runtimePolicy })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(opening);
      const retiring = yield* manager.detach(retirement).pipe(
        Effect.exit,
        Effect.tap(() => Deferred.succeed(retirementCompleted, undefined)),
        Effect.forkScoped({ startImmediately: true }),
      );
      assert.isFalse(yield* Deferred.isDone(retirementCompleted));
      assert.equal((yield* Ref.get(state)).openCount, 1);
      assert.equal((yield* Ref.get(state)).closeCount, 1);
      yield* Deferred.succeed(finishOpen, undefined);
      yield* Fiber.join(reopened);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(retiring)));
      assert.equal((yield* Ref.get(state)).openCount, 2);
      assert.equal((yield* Ref.get(state)).closeCount, 1);
      assert.isFalse(yield* manager.isLive(providerSessionId));
      const receipt = yield* persistConfirmedSessionRetirement(
        "confirmed-inflight-reopen:failed-replacement",
        retirement,
      );
      assert.equal(receipt.status, "failed");
      assert.include(receipt.lastError!, "retirement_unconfirmed");
    }).pipe(
      Effect.ensuring(Deferred.succeed(finishOpen, undefined)),
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60000,
          capabilities: ExclusiveCapabilities,
          confirmsSessionRetirement: true,
          beforeOpen: () =>
            Ref.get(state).pipe(
              Effect.flatMap((current) =>
                current.openCount === 1
                  ? Deferred.succeed(opening, undefined).pipe(
                      Effect.andThen(Deferred.await(finishOpen)),
                    )
                  : Effect.void,
              ),
            ),
          beforeScopeClose: ({ generation }) =>
            generation === 2 ? Effect.die("replacement close failed") : Effect.void,
        }),
      ),
    );
  }),
);

it.effect(
  "lifecycle failed Pi raw open blocks same-session retry until its scope really closes",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const rawOpens = yield* Ref.make(0);
      const closing = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
      const finishClose = yield* Deferred.make<void>();
      const adapterLayer = Layer.unwrap(
        makeProviderAdapter(state, {
          capabilities: ExclusiveCapabilities,
          confirmsSessionRetirement: true,
          spawnBeforeOpen: true,
          beforeOpen: () =>
            Ref.getAndUpdate(rawOpens, (count) => count + 1).pipe(
              Effect.flatMap((count) =>
                count === 0 ? Effect.die("Pi raw open failed") : Effect.void,
              ),
            ),
          beforeScopeClose: () =>
            Effect.gen(function* () {
              if ((yield* Ref.get(rawOpens)) !== 1) return;
              yield* Deferred.succeed(closing, yield* Effect.fiber);
              yield* Deferred.await(finishClose);
            }),
        }).pipe(
          Effect.map((adapter) =>
            ProviderAdapterRegistry.layerSingle({
              ...adapter,
              driver: PI_DRIVER,
              instanceId: piGateSelection.instanceId,
              openSession: (input) =>
                adapter.openSession(input).pipe(
                  Effect.map((runtime) => ({
                    ...runtime,
                    driver: PI_DRIVER,
                    instanceId: piGateSelection.instanceId,
                    providerSession: {
                      ...runtime.providerSession,
                      driver: PI_DRIVER,
                      providerInstanceId: piGateSelection.instanceId,
                    },
                  })),
                ),
            }),
          ),
        ),
      ).pipe(Layer.provide(McpProviderSessions.layer));
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("failed-pi-raw-open");
        const providerSessionId = ProviderSessionId.make("failed-pi-raw-open:session");
        const native = {
          ...makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
          id: ids.derive.providerThread({
            driver: PI_DRIVER,
            nativeThreadId: "failed-pi-raw-open",
          }),
          driver: PI_DRIVER,
          providerInstanceId: piGateSelection.instanceId,
          nativeThreadRef: {
            driver: PI_DRIVER,
            nativeId: "failed-pi-raw-open",
            strength: "strong" as const,
          },
        };
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({
          events: [
            {
              ...created,
              payload: {
                ...created.payload,
                providerInstanceId: piGateSelection.instanceId,
                modelSelection: piGateSelection,
                activeProviderThreadId: native.id,
              },
            },
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: native,
            },
          ],
        });
        const activate = {
          threadId,
          providerThreadId: native.id,
          providerSessionId,
          modelSelection: piGateSelection,
          runtimePolicy,
        };
        const opening = yield* manager.open(activate).pipe(Effect.exit, Effect.forkScoped);
        const closeFiber = yield* Deferred.await(closing);
        yield* TestClock.adjust("30 seconds");
        assert.isTrue(Exit.isFailure(yield* Fiber.join(opening)));
        assert.equal(yield* Ref.get(rawOpens), 1);
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isFalse(yield* manager.isLive(providerSessionId));
        const blocked = yield* manager.open(activate).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(blocked));
        if (Exit.isFailure(blocked))
          assert.include(Cause.pretty(blocked.cause), "retirement_unconfirmed");
        assert.equal(yield* Ref.get(rawOpens), 1);

        yield* Deferred.succeed(finishClose, undefined);
        yield* Fiber.await(closeFiber);
        assert.equal((yield* Ref.get(state)).closeCount, 1);
        yield* manager.open(activate);
        assert.equal(yield* Ref.get(rawOpens), 2);
        yield* manager.close(providerSessionId);
        assert.equal((yield* Ref.get(state)).closeCount, 2);
      }).pipe(
        Effect.ensuring(Deferred.succeed(finishClose, undefined)),
        Effect.provide(layerTest({ state, idleTimeoutMs: 60000, adapterLayer })),
      );
    }),
);

it.effect.each([
  { operation: "detach", close: "pending" },
  { operation: "close", close: "pending" },
  { operation: "detach", close: "completed" },
  { operation: "close", close: "completed" },
] as const)(
  "lifecycle strict retirement rechecks concurrent $operation scope exit ($close)",
  ({ operation, close }) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const readReached = yield* Deferred.make<void>();
      const finishRead = yield* Deferred.make<void>();
      const closing = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
      const finishClose = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const { manager, threadId, providerSessionId, retirement, outbox } =
          yield* prepareConfirmedSessionRetirement(`concurrent-close:${operation}:${close}`);
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const originalRead = store.getThreadRecords;
        const armed = yield* Ref.make(true);
        const pausedRead: typeof originalRead = (readThreadId, fields, filter) =>
          Effect.gen(function* () {
            if (
              readThreadId === threadId &&
              fields.length === 3 &&
              fields.some((field) => field === "providerThreads") &&
              fields.some((field) => field === "providerTurns") &&
              fields.some((field) => field === "runs") &&
              (yield* Ref.getAndSet(armed, false))
            ) {
              yield* Deferred.succeed(readReached, undefined);
              yield* Deferred.await(finishRead);
            }
            return yield* originalRead(readThreadId, fields, filter);
          });
        // Keep the real shared store and query; pause only the strict branch's first read.
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            Object.defineProperty(store, "getThreadRecords", { value: pausedRead }),
          ),
          () =>
            Effect.sync(() =>
              Object.defineProperty(store, "getThreadRecords", { value: originalRead }),
            ),
        );
        const effectId = `concurrent-close:${operation}:${close}:retirement`;
        const strict = yield* persistConfirmedSessionRetirement(effectId, retirement).pipe(
          Effect.forkScoped,
        );
        yield* Deferred.await(readReached);
        const ordinary = yield* (
          operation === "detach"
            ? manager.detach({ threadId, providerSessionId, detail: "client-requested" })
            : manager.close(providerSessionId)
        ).pipe(Effect.exit, Effect.forkScoped);
        const closeFiber = yield* Deferred.await(closing);
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        if (close === "completed") {
          yield* Deferred.succeed(finishClose, undefined);
          yield* Fiber.await(closeFiber);
          assert.isTrue(Exit.isSuccess(yield* Fiber.join(ordinary)));
          assert.equal((yield* Ref.get(state)).closeCount, 1);
        }
        yield* Deferred.succeed(finishRead, undefined);
        const receipt = yield* Fiber.join(strict);
        if (close === "pending") {
          assert.equal((yield* Ref.get(state)).closeCount, 0);
          assert.isFalse(yield* Deferred.isDone(finishClose));
          assert.notEqual(
            receipt.status,
            "succeeded",
            "retirement must wait for the captured scope exit",
          );
          assert.equal(receipt.status, "failed");
          assert.include(receipt.lastError!, "retirement_unconfirmed");
          assert.equal(receipt.attemptCount, 1);
          const stillPending = yield* manager.detach(retirement).pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(stillPending));
          if (Exit.isFailure(stillPending))
            assert.include(Cause.pretty(stillPending.cause), "retirement_unconfirmed");
          assert.equal(
            (yield* manager
              .open({ threadId, providerSessionId, modelSelection, runtimePolicy })
              .pipe(Effect.flip))._tag,
            "ProviderSessionStaleBindingError",
          );
          assert.equal((yield* Ref.get(state)).openCount, 1);
          yield* Deferred.succeed(finishClose, undefined);
          yield* Fiber.await(closeFiber);
          assert.isTrue(Exit.isSuccess(yield* Fiber.join(ordinary)));
          assert.equal((yield* Ref.get(state)).closeCount, 1);
          yield* manager.detach(retirement);
          const settled = Option.getOrThrow(yield* outbox.get(effectId));
          assert.equal(settled.status, "failed");
          assert.equal(settled.attemptCount, 1);
        } else {
          assert.equal(receipt.status, "succeeded", receipt.lastError ?? undefined);
          assert.equal(receipt.attemptCount, 1);
          yield* manager.detach(retirement);
        }
      }).pipe(
        Effect.ensuring(
          Deferred.succeed(finishRead, undefined).pipe(
            Effect.andThen(Deferred.succeed(finishClose, undefined)),
          ),
        ),
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60000,
            capabilities: ExclusiveCapabilities,
            confirmsSessionRetirement: true,
            beforeScopeClose: () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(closing, yield* Effect.fiber);
                yield* Deferred.await(finishClose);
              }),
          }),
        ),
      );
    }),
);

it.effect.each([CodexCapabilities, ExclusiveCapabilities])(
  "lifecycle rejects retirement without a provider closure guarantee (%j)",
  (capabilities) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("unconfirmed:retirement");
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* sink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now }),
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
            },
          ],
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        const result = yield* manager
          .detach({ threadId, providerSessionId, retirementRevision: 0 })
          .pipe(Effect.result);
        assert.equal(result._tag, "Failure");
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isEmpty((yield* Ref.get(state)).unloadedNativeThreadIds);
      }).pipe(
        Effect.provide(
          layerTest({ state, idleTimeoutMs: 60000, capabilities, confirmsRetirement: false }),
        ),
      );
    }),
);

it.effect.each(["succeeded", "failed"] as const)(
  "lifecycle retirement %s blocks new instances until the exact attachment receipt settles",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const entered = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const beforeUnload = Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Deferred.await(finish)),
        Effect.andThen(outcome === "failed" ? Effect.die("native unload failed") : Effect.void),
      );
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("retiring-root");
        const other = ThreadId.make("other-root");
        const oldId = ids.derive.providerSession({ providerInstanceId: modelSelection.instanceId });
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({
          events: [
            created,
            yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: other, now }),
          ],
        });
        const open = { threadId, providerSessionId: oldId, modelSelection, runtimePolicy };
        const old = yield* manager.open(open);
        const otherRuntime = yield* manager.open({ ...open, threadId: other });
        assert.strictEqual(otherRuntime, old);
        const native = {
          ...makeProviderThread({ idAllocator: ids, threadId, providerSessionId: oldId, now }),
          nativeStorage: { type: "resolved" as const, canonicalRoot: "/fixtures/native" },
        };
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: native,
            },
          ],
        });
        for (const lifecycleRevision of [1, 2])
          yield* sink.write({
            events: [
              {
                ...created,
                id: yield* ids.allocate.event({ threadId }),
                type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
                payload: {
                  ...created.payload,
                  lifecycleRevision,
                  archivedAt: lifecycleRevision === 1 ? now : null,
                },
              },
            ],
          });
        const effectId = "effect:retire-exact-attachment";
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId: CommandId.make("command:retire-exact"),
            threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId: oldId,
              retirementRevision: 0,
              retirementSourceToken: ThreadLifecycleGuard.lifecycleSourceForPath([created.payload])
                .sourceToken,
            },
          },
        ]);
        const newId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
          incarnation: {
            threadId,
            sourceToken:
              (yield* (yield* ThreadLifecycleGuard.ThreadLifecycleGuard).resolveLifecycleSource(
                threadId,
              )).sourceToken,
          },
        });
        const activate = { ...open, providerSessionId: newId };
        const pending = yield* manager.open(activate).pipe(Effect.flip);
        assert.equal(pending._tag, "ProviderSessionStaleBindingError");
        yield* outbox.claimNext({ workerId: "worker" });
        const retirement = yield* manager
          .detach({ providerSessionId: oldId, threadId, retirementRevision: 0 })
          .pipe(Effect.exit, Effect.forkScoped);
        yield* Deferred.await(entered);
        const running = yield* manager.open(activate).pipe(Effect.flip);
        assert.equal(running._tag, "ProviderSessionStaleBindingError");
        assert.equal((yield* Ref.get(state)).openCount, 1);
        assert.equal((yield* Ref.get(state)).resumeCount, 0);
        yield* otherRuntime.resumeThread({
          threadId: other,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: other,
            providerSessionId: oldId,
            now,
          }),
        });
        yield* Deferred.succeed(finish, undefined);
        const retired = yield* Fiber.join(retirement);
        if (outcome === "failed") {
          assert.isTrue(Exit.isFailure(retired));
          yield* outbox.fail({
            effectId,
            workerId: "worker",
            error: "Native attachment retirement failed.",
          });
          const failed = yield* manager.open(activate).pipe(Effect.flip);
          assert.equal(failed._tag, "ProviderSessionStaleBindingError");
          assert.equal((yield* Ref.get(state)).openCount, 1);
        } else {
          assert.isTrue(Exit.isSuccess(retired));
          assert.equal(
            (yield* manager.open(activate).pipe(Effect.flip))._tag,
            "ProviderSessionStaleBindingError",
          );
          yield* outbox.succeed({ effectId, workerId: "worker" });
          const fresh = yield* manager.open(activate);
          const resumed = yield* fresh.resumeThread({ threadId, providerThread: native });
          assert.deepEqual(resumed.nativeThreadRef, native.nativeThreadRef);
          assert.deepEqual(resumed.nativeStorage, native.nativeStorage);
          assert.equal(resumed.id, native.id);
          assert.strictEqual(yield* manager.open(activate), fresh);
        }
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isTrue(yield* manager.isLive(oldId));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000, beforeUnload })));
    }),
);

it.effect(
  "lifecycle runless children require an immutable binding captured at native creation",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const now = yield* DateTime.now;
        const r = ThreadId.make("native-source:R"),
          c = ThreadId.make("native-source:C");
        const root = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: r, now });
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: c, now });
        const child = {
          ...created,
          payload: {
            ...created.payload,
            projectId: root.payload.projectId,
            lineage: {
              parentThreadId: r,
              relationshipToParent: "subagent" as const,
              rootThreadId: r,
            },
          },
        };
        yield* sink.write({ events: [root, child] });
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        const runtime = yield* manager.open({
          threadId: r,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const queue = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId))!;
        const request = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId: c,
          providerSessionId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: c,
            providerSessionId,
            now,
          }),
          now,
        });
        const send = Effect.fn("test.sendNativeChildEvents")(function* (
          events: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
        ) {
          assert.isDefined(runtime.subscribeEvents);
          if (runtime.subscribeEvents === undefined) return;
          const barrier = yield* runtime.subscribeEvents();
          yield* Queue.offerAll(queue, [
            ...events,
            {
              type: "provider_session.updated",
              driver: CODEX_DRIVER,
              providerSession: runtime.providerSession,
            },
          ]);
          assert.isTrue(
            Option.isSome(
              yield* barrier.events.pipe(
                Stream.filter((event) => event.type === "provider_session.updated"),
                Stream.runHead,
              ),
            ),
          );
        });
        yield* send(request.providerEvents);
        assert.isEmpty(
          (yield* projections.getThreadRecords(c, ["runtimeRequests"])).runtimeRequests,
        );
        yield* send([
          { type: "app_thread.created", driver: CODEX_DRIVER, appThread: child.payload },
          ...request.providerEvents,
        ]);
        assert.equal(
          (yield* projections.getThreadRecords(c, ["runtimeRequests"])).runtimeRequests[0]?.status,
          "pending",
        );
        for (const lifecycleRevision of [1, 2])
          yield* sink.write({
            events: [
              {
                ...child,
                id: yield* ids.allocate.event({ threadId: c }),
                type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
                payload: {
                  ...child.payload,
                  lifecycleRevision,
                  archivedAt: lifecycleRevision === 1 ? now : null,
                },
              },
            ],
          });
        const before = yield* projections.getThreadRecords(c, ["runtimeRequests"]);
        const late = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId: c,
          providerSessionId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: c,
            providerSessionId,
            now,
          }),
          now,
        });
        yield* send([
          { type: "app_thread.created", driver: CODEX_DRIVER, appThread: child.payload },
          ...late.providerEvents,
        ]);
        assert.deepEqual(
          (yield* projections.getThreadRecords(c, ["runtimeRequests"])).runtimeRequests,
          before.runtimeRequests,
        );
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect(
  "lifecycle rejects an old child attachment after its owner archives and immediately restores",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const guards = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const now = yield* DateTime.now;
        const ownerId = ThreadId.make("thread:lifecycle-owner");
        const threadId = ThreadId.make("thread:lifecycle-owned-child");
        const otherId = ThreadId.make("thread:lifecycle-independent");
        const owner = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: ownerId, now });
        const child = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({
          events: [
            owner,
            {
              ...child,
              payload: {
                ...child.payload,
                projectId: owner.payload.projectId,
                lineage: {
                  parentThreadId: ownerId,
                  relationshipToParent: "subagent",
                  rootThreadId: ownerId,
                },
              },
            },
            yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now }),
          ],
        });
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        const other = yield* manager.open({
          threadId: otherId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const request = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId,
          providerSessionId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId,
            providerSessionId,
            now,
          }),
          now,
        });
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
            },
          ],
        });
        const oldSource = yield* guards.resolveLifecycleSource(threadId);
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const queue = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId))!;
        const callback = yield* Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(Queue.offerAll(queue, request.providerEvents)),
          Effect.forkScoped,
        );
        yield* Deferred.await(entered);
        for (const lifecycleRevision of [1, 2])
          yield* sink.write({
            events: [
              {
                ...owner,
                id: yield* ids.allocate.event({ threadId: ownerId }),
                type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
                payload: {
                  ...owner.payload,
                  lifecycleRevision,
                  archivedAt: lifecycleRevision === 1 ? now : null,
                },
              },
            ],
          });
        assert.equal((yield* projections.getThreadShell(threadId))?.lifecycleRevision, 0);
        const source = yield* guards.resolveLifecycleSource(threadId);
        assert.notEqual(source.sourceToken, oldSource.sourceToken);
        assert.isFalse(source.isLegacy);
        const open = { threadId, providerSessionId, modelSelection, runtimePolicy };
        assert.equal(
          (yield* manager.open(open).pipe(Effect.flip))._tag,
          "ProviderSessionStaleBindingError",
        );
        const freshId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
          incarnation: { threadId, sourceToken: source.sourceToken },
        });
        assert.equal(
          (yield* manager.open({ ...open, providerSessionId: freshId }).pipe(Effect.flip))._tag,
          "ProviderSessionStaleBindingError",
        );
        yield* manager.detach({
          providerSessionId,
          threadId,
          retirementRevision: 0,
          retirementSourceToken: oldSource.sourceToken,
        });
        const effectId = "effect:owner-retirement";
        yield* outbox.enqueue([
          {
            id: effectId,
            commandId: CommandId.make("command:owner-retirement"),
            threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId,
              retirementRevision: 0,
              retirementSourceToken: oldSource.sourceToken,
            },
          },
        ]);
        yield* outbox.claimNext({ workerId: "owner-worker" });
        yield* outbox.succeed({ effectId, workerId: "owner-worker" });
        const fresh = yield* manager.open({ ...open, providerSessionId: freshId });
        assert.strictEqual(yield* manager.open({ ...open, providerSessionId: freshId }), fresh);
        assert.strictEqual(yield* manager.open({ ...open, threadId: otherId }), other);
        assert.isDefined(other.subscribeEvents);
        if (other.subscribeEvents === undefined) return;
        const barrier = yield* other.subscribeEvents();
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(callback);
        yield* Queue.offer(queue, {
          type: "provider_session.updated",
          driver: CODEX_DRIVER,
          providerSession: other.providerSession,
        });
        assert.isTrue(Option.isSome(yield* barrier.events.pipe(Stream.runHead)));
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.equal(
          (yield* projections.getThreadRecords(threadId, ["runtimeRequests"])).runtimeRequests.find(
            (candidate) => candidate.id === request.requestId,
          )?.status,
          undefined,
        );
        const freshRequest = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId,
          providerSessionId: freshId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId,
            providerSessionId: freshId,
            now,
          }),
          now,
        });
        assert.isDefined(fresh.subscribeEvents);
        if (fresh.subscribeEvents === undefined) return;
        const freshBarrier = yield* fresh.subscribeEvents();
        const freshQueue = (yield* Ref.get(state)).eventQueues.get(String(freshId))!;
        yield* Queue.offerAll(freshQueue, freshRequest.providerEvents);
        yield* Queue.offer(freshQueue, {
          type: "provider_session.updated",
          driver: CODEX_DRIVER,
          providerSession: fresh.providerSession,
        });
        assert.isTrue(Option.isSome(yield* freshBarrier.events.pipe(Stream.runHead)));
        assert.equal(
          (yield* projections.getThreadRecords(threadId, ["runtimeRequests"])).runtimeRequests.find(
            (candidate) => candidate.id === freshRequest.requestId,
          )?.status,
          "pending",
        );
        // S0 remains an old source even after the successful S2 activation.
        const oldBarrier = yield* other.subscribeEvents();
        yield* Queue.offerAll(queue, request.providerEvents);
        yield* Queue.offer(queue, {
          type: "provider_session.updated",
          driver: CODEX_DRIVER,
          providerSession: other.providerSession,
        });
        assert.isTrue(Option.isSome(yield* oldBarrier.events.pipe(Stream.runHead)));
        assert.equal(
          (yield* projections.getThreadRecords(threadId, ["runtimeRequests"])).runtimeRequests.find(
            (candidate) => candidate.id === request.requestId,
          )?.status,
          undefined,
        );
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect(
  "ProviderSessionManagerV2 routes committed runtime request responses through the effect worker and service",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("runtime-response:committed");
        const providerSessionId = yield* ids.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* sink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now })],
        });
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        const pending = yield* makePendingRuntimeRequestEvents({
          idAllocator: ids,
          threadId,
          providerSessionId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId,
            providerSessionId,
            now,
          }),
          now,
        });
        yield* sink.write({ events: pending.events });
        const response = {
          threadId,
          providerSessionId,
          requestId: pending.requestId,
          decision: "accept" as const,
        };
        assert.equal(
          (yield* service.respond(response).pipe(Effect.flip)).reason,
          "request-not-ready",
        );
        assert.isEmpty((yield* Ref.get(state)).runtimeRequestResponses);
        const request = (yield* projections.getRuntimeRequest(threadId, pending.requestId))!;
        const effectId = "runtime-response:committed";
        yield* sink.writeWithEffects({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "runtime-request.updated",
              threadId,
              occurredAt: now,
              payload: { ...request, status: "resolved", decision: "accept", resolvedAt: now },
            },
          ],
          effects: [
            {
              id: effectId,
              commandId: CommandId.make("command:runtime-response"),
              threadId,
              request: {
                type: "runtime-request.respond",
                providerSessionId,
                requestId: pending.requestId,
                decision: "accept",
              },
            },
          ],
        });
        assert.equal(
          (yield* projections.getRuntimeRequest(threadId, pending.requestId))?.status,
          "resolved",
        );
        assert.isEmpty((yield* Ref.get(state)).runtimeRequestResponses);
        const layerResponseWorker = EffectWorker.layerWithOptions({
          workerId: "runtime-response-worker",
          maxAttempts: 1,
        }).pipe(Layer.provide(layerSessionExecutor));
        yield* Effect.gen(function* () {
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          assert.equal(yield* worker.drain(), 1);
        }).pipe(Effect.provide(layerResponseWorker));
        const receipt = yield* outbox.get(effectId);
        assert.isTrue(Option.isSome(receipt));
        if (Option.isSome(receipt)) {
          assert.equal(receipt.value.status, "succeeded");
          assert.equal(receipt.value.attemptCount, 1);
        }
        assert.deepEqual((yield* Ref.get(state)).runtimeRequestResponses, [
          { requestId: pending.requestId, decision: "accept" },
        ]);
      }).pipe(
        Effect.provide(
          RuntimeRequestService.layer.pipe(
            Layer.provideMerge(layerTest({ state, idleTimeoutMs: 1000 })),
          ),
        ),
      );
    }),
);

it.effect.each([
  "pending",
  "expired",
  "not-resumable",
  "wrong-session",
  "wrong-request",
  "unattached-thread",
  "released-runtime",
  "retired-attachment",
  "stale-revision",
  "stale-source",
] as const)("ProviderSessionManagerV2 rejects runtime request responses from %s", (boundary) =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    yield* Effect.gen(function* () {
      const sink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
      const now = yield* DateTime.now;
      const ownerId = ThreadId.make("runtime-response:owner");
      const threadId = ThreadId.make("runtime-response:boundary");
      const otherId = ThreadId.make("runtime-response:other");
      const owner = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: ownerId, now });
      const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
      yield* sink.write({
        events: [
          owner,
          {
            ...created,
            payload: {
              ...created.payload,
              projectId: owner.payload.projectId,
              lineage: {
                parentThreadId: ownerId,
                relationshipToParent: "subagent",
                rootThreadId: ownerId,
              },
            },
          },
          yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: otherId, now }),
        ],
      });
      const providerSessionId = yield* ids.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      const runtime = yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      const requestThreadId = boundary === "unattached-thread" ? otherId : threadId;
      const pending = yield* makePendingRuntimeRequestEvents({
        idAllocator: ids,
        threadId: requestThreadId,
        providerSessionId,
        providerThread: makeProviderThread({
          idAllocator: ids,
          threadId: requestThreadId,
          providerSessionId,
          now,
        }),
        now,
      });
      yield* sink.write({ events: pending.events });
      const request = (yield* projections.getRuntimeRequest(requestThreadId, pending.requestId))!;
      yield* sink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId: requestThreadId }),
            type: "runtime-request.updated",
            threadId: requestThreadId,
            occurredAt: now,
            payload: {
              ...request,
              status:
                boundary === "pending"
                  ? "pending"
                  : boundary === "expired"
                    ? "expired"
                    : "resolved",
              responseCapability:
                boundary === "not-resumable"
                  ? { type: "not_resumable", reason: "Fixture request cannot resume." }
                  : {
                      type: "live",
                      providerSessionId:
                        boundary === "wrong-session"
                          ? ProviderSessionId.make("other-session")
                          : providerSessionId,
                    },
              resolvedAt: boundary === "pending" ? null : now,
            },
          },
        ],
      });
      if (boundary === "stale-revision" || boundary === "stale-source") {
        const target = boundary === "stale-source" ? owner : created;
        for (const lifecycleRevision of [1, 2]) {
          yield* sink.write({
            events: [
              {
                ...target,
                id: yield* ids.allocate.event({ threadId: target.threadId }),
                type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
                payload: {
                  ...target.payload,
                  lifecycleRevision,
                  archivedAt: lifecycleRevision === 1 ? now : null,
                },
              },
            ],
          });
        }
        assert.equal(
          (yield* projections.getThreadShell(threadId))?.lifecycleRevision,
          boundary === "stale-source" ? 0 : 2,
        );
      }
      if (boundary === "retired-attachment") {
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
            },
          ],
        });
        yield* manager.open({
          threadId: otherId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* manager.detach({ threadId, providerSessionId, retirementRevision: 0 });
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }
      if (boundary === "released-runtime") {
        yield* manager.release({ providerSessionId, reason: "manual_shutdown" });
        assert.isTrue(Option.isNone(yield* manager.get(providerSessionId)));
        assert.equal(
          (yield* service
            .respond({
              threadId,
              providerSessionId,
              requestId: pending.requestId,
              decision: "accept",
            })
            .pipe(Effect.flip)).reason,
          "provider-session-not-active",
        );
      }
      const response = {
        requestId:
          boundary === "wrong-request"
            ? yield* ids.allocate.runtimeRequest({
                driver: CODEX_DRIVER,
                nativeRequestId: "unknown-approval",
              })
            : pending.requestId,
        decision: "accept" as const,
      };
      const rejected = yield* runtime.respondToRuntimeRequest(response).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(rejected));
      if (Exit.isFailure(rejected)) {
        assert.include(
          Cause.pretty(rejected.cause),
          boundary === "stale-revision" ||
            boundary === "stale-source" ||
            boundary === "retired-attachment"
            ? "ProviderSessionStaleBindingError"
            : "Unknown runtime request source.",
        );
      }
      assert.isEmpty((yield* Ref.get(state)).runtimeRequestResponses);
    }).pipe(
      Effect.provide(
        RuntimeRequestService.layer.pipe(
          Layer.provideMerge(layerTest({ state, idleTimeoutMs: 1000 })),
        ),
      ),
    );
  }),
);

it.effect.each([
  { name: "default load key", normalizeThreadLoadModelSelection: undefined },
  {
    name: "Codex load key",
    normalizeThreadLoadModelSelection: normalizeCodexThreadLoadModelSelection,
  },
])(
  "ProviderSessionManagerV2 opens one shared runtime, broadcasts events, and detaches threads independently ($name)",
  ({ normalizeThreadLoadModelSelection }) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const listening = yield* Ref.make(true);
      const effect = Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const projectId = yield* idAllocator.allocate.project({
          fixtureName: "provider-session-manager-shared-runtime",
        });
        const firstThreadId = yield* idAllocator.allocate.thread({
          fixtureName: "provider-session-manager-shared-runtime-a",
          projectId,
        });
        const secondThreadId = yield* idAllocator.allocate.thread({
          fixtureName: "provider-session-manager-shared-runtime-b",
          projectId,
        });
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });

        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator, threadId: firstThreadId, now }),
            yield* makeThreadCreatedEvent({ idAllocator, threadId: secondThreadId, now }),
          ],
        });
        const firstProviderThread = makeProviderThread({
          idAllocator,
          threadId: firstThreadId,
          providerSessionId,
          now,
        });
        const secondProviderThread = makeProviderThread({
          idAllocator,
          threadId: secondThreadId,
          providerSessionId,
          now,
          nativeThreadId: "native-thread-second",
        });
        const firstRunId = idAllocator.derive.run({ threadId: firstThreadId, ordinal: 1 });
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId: firstThreadId }),
              type: "provider-thread.updated",
              threadId: firstThreadId,
              driver: CODEX_DRIVER,
              occurredAt: now,
              payload: firstProviderThread,
            },
            {
              id: yield* idAllocator.allocate.event({ threadId: firstThreadId }),
              type: "provider-turn.updated",
              threadId: firstThreadId,
              runId: firstRunId,
              driver: CODEX_DRIVER,
              occurredAt: now,
              payload: {
                id: idAllocator.derive.providerTurn({
                  driver: CODEX_DRIVER,
                  nativeTurnId: "native-turn-shared-runtime-a",
                }),
                providerThreadId: firstProviderThread.id,
                nodeId: idAllocator.derive.rootNode({ runId: firstRunId }),
                runAttemptId: null,
                nativeTurnRef: null,
                ordinal: 1,
                status: "running",
                startedAt: now,
                completedAt: null,
              },
            },
          ],
        });
        const firstRuntime = yield* manager.open({
          threadId: firstThreadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const secondRuntime = yield* manager.open({
          threadId: secondThreadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });

        assert.strictEqual(firstRuntime, secondRuntime);
        assert.equal((yield* Ref.get(state)).openCount, 1);
        const resumeSecondThread = secondRuntime.resumeThread({
          providerThread: secondProviderThread,
          threadId: secondThreadId,
          modelSelection: {
            ...modelSelection,
            options: [{ id: "reasoningEffort", value: "medium" }],
          },
          runtimePolicy,
        });
        yield* resumeSecondThread;
        yield* resumeSecondThread;
        assert.equal((yield* Ref.get(state)).resumeCount, 1);
        let resumeCount = 1;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const appThread = (yield* projectionStore.getThreadProjection(secondThreadId)).thread;
        const turnEvents = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId));
        assert.isDefined(turnEvents);
        for (const [index, effort] of ["medium", "high", "medium"].entries()) {
          const selection = {
            ...modelSelection,
            options: [{ id: "reasoningEffort", value: effort }],
          } satisfies ModelSelection;
          yield* secondRuntime.resumeThread({
            providerThread: secondProviderThread,
            threadId: secondThreadId,
            modelSelection: selection,
            runtimePolicy,
          });
          const ordinal = index + 1;
          const runId = idAllocator.derive.run({ threadId: secondThreadId, ordinal });
          yield* secondRuntime.startTurn({
            appThread,
            threadId: secondThreadId,
            runId,
            runOrdinal: ordinal,
            providerTurnOrdinal: ordinal,
            attemptId: idAllocator.derive.runAttempt({ runId, attemptOrdinal: 1 }),
            rootNodeId: idAllocator.derive.rootNode({ runId }),
            providerThread: secondProviderThread,
            message: {
              createdBy: "user",
              creationSource: "web",
              messageId: yield* idAllocator.allocate.message({
                threadId: secondThreadId,
                ordinal,
              }),
              text: "turn",
              attachments: [],
            },
            modelSelection: selection,
            runtimePolicy,
          });
          const subscription = yield* secondRuntime.subscribeEvents!();
          const terminal = yield* subscription.events.pipe(
            Stream.filter((event) => event.type === "turn.terminal"),
            Stream.runHead,
            Effect.forkScoped,
          );
          yield* Queue.offer(turnEvents!, {
            type: "turn.terminal",
            driver: CODEX_DRIVER,
            providerThreadId: secondProviderThread.id,
            providerTurnId: idAllocator.derive.providerTurn({
              driver: CODEX_DRIVER,
              nativeTurnId: `native-effort-turn-${ordinal}`,
            }),
            runOrdinal: ordinal,
            status: "completed",
            failure: null,
            threadDisposition: "reusable",
          });
          yield* Fiber.join(terminal);
          if (normalizeThreadLoadModelSelection === undefined && index > 0) resumeCount++;
          assert.equal((yield* Ref.get(state)).resumeCount, resumeCount, `${effort} effort reload`);
        }
        // The viewer returns while a dev server is still keeping both idle timers alive.
        yield* TestClock.adjust("3 minutes");
        yield* (yield* ThreadViewers.ThreadViewers).view(secondThreadId);
        yield* Ref.set(listening, false);
        yield* TestClock.adjust("3 minutes");
        assert.isTrue(yield* manager.isLive(providerSessionId));
        yield* resumeSecondThread;
        assert.equal((yield* Ref.get(state)).resumeCount, resumeCount);
        yield* secondRuntime.resumeThread({
          providerThread: secondProviderThread,
          threadId: secondThreadId,
          modelSelection: { ...modelSelection, model: "gpt-5.4-mini" },
          runtimePolicy,
        });
        assert.equal((yield* Ref.get(state)).resumeCount, ++resumeCount);
        yield* resumeSecondThread;
        assert.equal((yield* Ref.get(state)).resumeCount, ++resumeCount);
        const subscribe = firstRuntime.subscribeEvents;
        assert.isDefined(subscribe);
        if (subscribe === undefined) return;
        const firstSubscription = yield* subscribe();
        const secondSubscription = yield* subscribe();
        const queue = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId));
        assert.isDefined(queue);
        yield* Queue.offer(queue!, {
          type: "provider_session.updated",
          driver: CODEX_DRIVER,
          providerSession: firstRuntime.providerSession,
        });
        const received = yield* Effect.all([
          firstSubscription.events.pipe(Stream.runHead),
          secondSubscription.events.pipe(Stream.runHead),
        ]);
        assert.isTrue(received.every(Option.isSome));
        assert.isTrue(
          received.every(
            (event) => Option.isSome(event) && event.value.type === "provider_session.updated",
          ),
        );

        yield* manager.detach({ providerSessionId, threadId: secondThreadId });
        yield* manager.open({
          threadId: secondThreadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* resumeSecondThread;
        assert.equal((yield* Ref.get(state)).resumeCount, ++resumeCount);

        assert.deepEqual((yield* Ref.get(state)).unloadedNativeThreadIds, []);

        const reloadCases = [
          {
            name: "other model options",
            providerThread: secondProviderThread,
            selection: {
              ...modelSelection,
              options: [{ id: "serviceTier", value: "priority" }],
            },
            policy: runtimePolicy,
          },
          {
            name: "runtime policy",
            providerThread: secondProviderThread,
            selection: modelSelection,
            policy: { ...runtimePolicy, interactionMode: "plan" },
          },
        ] satisfies ReadonlyArray<{
          name: string;
          providerThread: OrchestrationV2ProviderThread;
          selection: ModelSelection;
          policy: ProviderAdapter.ProviderAdapterRuntimePolicy;
        }>;
        for (const { name, providerThread, selection, policy } of reloadCases) {
          const before = (yield* Ref.get(state)).resumeCount;
          yield* secondRuntime.resumeThread({
            providerThread,
            threadId: secondThreadId,
            modelSelection: selection,
            runtimePolicy: policy,
          });
          assert.equal((yield* Ref.get(state)).resumeCount, before + 1, `${name} did not reload`);
        }

        yield* manager.detach({ providerSessionId, threadId: firstThreadId });
        assert.isTrue(Option.isSome(yield* manager.get(providerSessionId)));
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.equal((yield* Ref.get(state)).interruptCount, 1);
        assert.deepEqual((yield* Ref.get(state)).unloadedNativeThreadIds, ["native-thread"]);

        yield* manager.detach({ providerSessionId, threadId: secondThreadId });
        yield* TestClock.adjust("2 minutes");
        assert.equal((yield* Ref.get(state)).closeCount, 1);
      });

      yield* effect.pipe(
        Effect.provide(
          layerTest({
            state,
            ...(normalizeThreadLoadModelSelection === undefined
              ? {}
              : { normalizeThreadLoadModelSelection }),
            portDiscoveryLayer: PortScanner.layerTestWith({
              hasAgentServerForThreads: () => Ref.get(listening),
            }),
            serverSettingsLayer: ServerSettings.layerTest(),
          }),
        ),
      );
    }),
);

it.effect(
  "ProviderSessionManagerV2 rejects a second thread when the provider runtime is exclusive",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const effect = Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const projectId = yield* idAllocator.allocate.project({
          fixtureName: "provider-session-manager-exclusive-runtime",
        });
        const firstThreadId = yield* idAllocator.allocate.thread({
          fixtureName: "provider-session-manager-exclusive-runtime-a",
          projectId,
        });
        const secondThreadId = yield* idAllocator.allocate.thread({
          fixtureName: "provider-session-manager-exclusive-runtime-b",
          projectId,
        });
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId: firstThreadId,
        });
        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator, threadId: firstThreadId, now }),
            yield* makeThreadCreatedEvent({ idAllocator, threadId: secondThreadId, now }),
          ],
        });

        yield* manager.open({
          threadId: firstThreadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const error = yield* manager
          .open({
            threadId: secondThreadId,
            providerSessionId,
            modelSelection,
            runtimePolicy,
          })
          .pipe(Effect.flip);

        assert.equal(error._tag, "ProviderSessionOpenError");
        assert.equal((yield* Ref.get(state)).openCount, 1);
      });

      yield* effect.pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 1000,
            capabilities: ExclusiveCapabilities,
            serverSettingsLayer: ServerSettings.layerTest(),
          }),
        ),
      );
    }),
);

it.effect.each([
  { kind: "exclusive", capabilities: ExclusiveCapabilities, reopen: true },
  { kind: "shared", capabilities: CodexCapabilities, reopen: false },
])("handles a workspace change for $kind sessions", ({ capabilities, reopen }) =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const fileSystem = yield* FileSystem.FileSystem;
    const cwd = yield* fileSystem.makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const threadId = ThreadId.make("thread-relocated-workspace");
      const providerSessionId = idAllocator.derive.providerSession({
        providerInstanceId: modelSelection.instanceId,
      });
      yield* eventSink.write({
        events: [
          yield* makeThreadCreatedEvent({ idAllocator, threadId, now: yield* DateTime.now }),
        ],
      });
      const input = { threadId, providerSessionId, modelSelection, runtimePolicy };
      const original = yield* manager.open(input);
      const moved = { ...input, runtimePolicy: { ...runtimePolicy, cwd } };
      const error = yield* manager
        .open({ ...moved, expectedDriver: ProviderDriverKind.make("antigravity") })
        .pipe(Effect.flip);
      assert.equal(error._tag, "ProviderSessionOpenError");
      assert.strictEqual(yield* manager.open(input), original);
      if (reopen) {
        const providerThread = makeProviderThread({
          idAllocator,
          threadId,
          providerSessionId,
          now: yield* DateTime.now,
        });
        const busy = yield* manager.holdForTurnStart(
          { providerSessionId, providerThreadId: providerThread.id, runOrdinal: 1 },
          manager.open(moved).pipe(Effect.flip),
        );
        assert.instanceOf(busy, ProviderSessionManager.ProviderSessionOpenError);
        assert.include(String(busy.cause), "busy in the previous working directory");
        assert.strictEqual(yield* manager.open(input), original);
      }
      const replacement = yield* manager.open(moved);
      assert.equal(replacement !== original, reopen);
      assert.equal(replacement.providerSession.cwd, reopen ? cwd : runtimePolicy.cwd);
      assert.strictEqual(yield* manager.open(moved), replacement);
    }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60_000, capabilities })));
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect.each(["missing", "file"] as const)(
  "rejects a %s workspace before opening a provider session",
  (workspaceState) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const root = yield* fileSystem.makeTempDirectoryScoped();
      const cwd = `${root}/workspace`;
      if (workspaceState === "file") yield* fileSystem.writeFileString(cwd, "not a directory");
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const threadId = ThreadId.make(`thread-${workspaceState}-workspace`);
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({
              idAllocator,
              threadId,
              now: yield* DateTime.now,
            }),
          ],
        });
        const error = yield* manager
          .open({
            threadId,
            providerSessionId,
            modelSelection,
            runtimePolicy: { ...runtimePolicy, cwd },
          })
          .pipe(Effect.flip);
        assert.instanceOf(error, ProviderWorkspaceMissingError);
        assert.equal(error.message, missingWorkspaceMessage(cwd));
        assert.equal((yield* Ref.get(state)).openCount, 0);
        assert.isTrue(Option.isNone(yield* manager.get(providerSessionId)));
        assert.deepEqual(
          (yield* projectionStore.getThreadProjection(threadId)).providerSessions,
          [],
        );
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60_000 })));
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect(
  "lifecycle retirement interrupts a native busy turn after its projection was cancelled",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread:retire-cancelled-busy");
        const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now });
        yield* sink.write({ events: [created] });
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        const providerThread = makeProviderThread({
          idAllocator: ids,
          threadId,
          providerSessionId,
          now,
        });
        const runId = ids.derive.run({ threadId, ordinal: 1 });
        const attemptId = ids.derive.runAttempt({ runId, attemptOrdinal: 1 });
        const run: OrchestrationV2Run = {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId: providerThread.id,
          userMessageId: yield* ids.allocate.message({ threadId, ordinal: 1 }),
          rootNodeId: ids.derive.rootNode({ runId }),
          activeAttemptId: attemptId,
          status: "cancelled",
          requestedAt: now,
          startedAt: now,
          completedAt: now,
          checkpointId: null,
          contextHandoffId: null,
        };
        yield* runtime.startTurn({
          appThread: created.payload,
          threadId,
          runId,
          runOrdinal: 1,
          providerTurnOrdinal: 7,
          attemptId,
          rootNodeId: run.rootNodeId!,
          providerThread,
          modelSelection,
          runtimePolicy,
          message: {
            createdBy: "user",
            creationSource: "web",
            messageId: run.userMessageId,
            text: "turn",
            attachments: [],
          },
        });
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: providerThread,
            },
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "run.created",
              threadId,
              occurredAt: now,
              payload: run,
            },
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-turn.updated",
              threadId,
              runId,
              occurredAt: now,
              payload: {
                id: ids.derive.providerTurn({
                  driver: CODEX_DRIVER,
                  nativeTurnId: "native-busy-cancelled",
                }),
                providerThreadId: providerThread.id,
                nodeId: run.rootNodeId!,
                runAttemptId: attemptId,
                nativeTurnRef: null,
                ordinal: 7,
                status: "cancelled",
                startedAt: now,
                completedAt: now,
              },
            },
            {
              ...created,
              id: yield* ids.allocate.event({ threadId }),
              type: "thread.archived",
              payload: { ...created.payload, lifecycleRevision: 1, archivedAt: now },
            },
          ],
        });
        yield* manager.detach({ providerSessionId, threadId, retirementRevision: 0 });
        assert.equal((yield* Ref.get(state)).interruptCount, 1);
        assert.deepEqual((yield* Ref.get(state)).unloadedNativeThreadIds, ["native-thread"]);
        assert.equal((yield* Ref.get(state)).closeCount, 0);
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 60000 })));
    }),
);

it.effect.each(["failed", "succeeded", "unsupported", "legacy-failed"] as const)(
  "lifecycle ordinary detach %s preserves the surviving shared thread",
  (outcome) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sink = yield* EventSink.EventSinkV2;
        const ids = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("task6:detach:R");
        const otherId = ThreadId.make("task6:detach:F");
        const providerSessionId = ids.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        for (const id of [threadId, otherId]) {
          yield* sink.write({
            events: [yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: id, now })],
          });
          yield* manager.open({ threadId: id, providerSessionId, modelSelection, runtimePolicy });
        }
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId }),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
            },
          ],
        });
        const result = yield* manager
          .detach({
            threadId,
            providerSessionId,
            ...(outcome === "legacy-failed"
              ? { requireConfirmedDetach: true }
              : {
                  lifecycle: {
                    commandId: CommandId.make("task6:detach"),
                    rootThreadId: threadId,
                    revision: 1,
                  },
                }),
          })
          .pipe(Effect.result);
        assert.equal(result._tag, outcome === "succeeded" ? "Success" : "Failure");
        const survivor = yield* manager.open({
          threadId: otherId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* survivor.resumeThread({
          threadId: otherId,
          providerThread: makeProviderThread({
            idAllocator: ids,
            threadId: otherId,
            providerSessionId,
            now,
          }),
        });
        assert.equal((yield* Ref.get(state)).resumeCount, 1);
        assert.deepEqual(
          (yield* Ref.get(state)).unloadedNativeThreadIds,
          outcome === "succeeded" ? ["native-thread"] : [],
        );
        assert.equal((yield* Ref.get(state)).closeCount, 0);
        assert.isTrue(yield* manager.isLive(providerSessionId));
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 60000,
            beforeUnload:
              outcome === "failed" || outcome === "legacy-failed"
                ? Effect.die("exact unload failed")
                : Effect.void,
            confirmsRetirement: outcome !== "unsupported",
          }),
        ),
      );
    }),
);

it.effect("detach retires the native thread before a last provider session stops", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    yield* Effect.gen(function* () {
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("task6:detach-live");
      const providerSessionId = ProviderSessionId.make("task6:detach-live-session");
      const lifecycleGuard = yield* ThreadLifecycleGuard.ThreadLifecycleGuard;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* sink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator: ids, threadId, now })],
      });
      const runtime = yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      yield* sink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId }),
            type: "provider-thread.updated",
            threadId,
            occurredAt: now,
            payload: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
          },
        ],
      });
      yield* runtime.resumeThread({
        threadId,
        providerThread: makeProviderThread({ idAllocator: ids, threadId, providerSessionId, now }),
      });
      assert.lengthOf(
        (yield* projections.getThreadRecords(threadId, ["providerThreads"])).providerThreads,
        1,
      );

      assert.isTrue(yield* manager.isLive(providerSessionId));
      const source = yield* lifecycleGuard.resolveLifecycleSource(threadId);
      yield* manager.detach({
        threadId,
        providerSessionId,
        lifecycle: {
          commandId: CommandId.make("task6:detach-live"),
          rootThreadId: threadId,
          revision: 1,
        },
        retirementRevision: source.lifecycleRevision,
        retirementSourceToken: source.sourceToken,
      });

      assert.deepEqual((yield* Ref.get(state)).unloadedNativeThreadIds, ["native-thread"]);
      assert.equal((yield* Ref.get(state)).closeCount, 1);
      assert.isFalse(yield* manager.isLive(providerSessionId));
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60000,
          capabilities: ExclusiveCapabilities,
        }),
      ),
    );
  }),
);

it.effect("lifecycle deletes a thread during startup and closes only that exact new session", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const startingId = ProviderSessionId.make("session:lifecycle-starting");
    yield* Effect.gen(function* () {
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const a = ThreadId.make("starting:A"),
        b = ThreadId.make("starting:B");
      const created = yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: a, now });
      yield* sink.write({
        events: [created, yield* makeThreadCreatedEvent({ idAllocator: ids, threadId: b, now })],
      });
      const shared = ids.derive.providerSession({ providerInstanceId: modelSelection.instanceId });
      const other = yield* manager.open({
        threadId: b,
        providerSessionId: shared,
        modelSelection,
        runtimePolicy,
      });
      const pending = yield* manager
        .open({ threadId: a, providerSessionId: startingId, modelSelection, runtimePolicy })
        .pipe(Effect.exit, Effect.forkScoped);
      yield* Deferred.await(entered);
      yield* (yield* ThreadOwnership.ThreadOwnership).withRoots(
        [a],
        sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId: a }),
              type: "thread.deleted",
              payload: { ...created.payload, lifecycleRevision: 1, deletedAt: now },
            },
          ],
        }),
      );
      yield* other.resumeThread({
        threadId: b,
        providerThread: makeProviderThread({
          idAllocator: ids,
          threadId: b,
          providerSessionId: shared,
          now,
        }),
      });
      yield* Deferred.succeed(release, undefined);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(pending)));
      assert.equal((yield* Ref.get(state)).closeCount, 1);
      assert.isFalse(yield* manager.isLive(startingId));
      assert.isTrue(yield* manager.isLive(shared));
      assert.isEmpty(
        (yield* projections.getThreadRecords(a, ["providerSessions"])).providerSessions,
      );
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          idleTimeoutMs: 60000,
          spawnBeforeOpen: true,
          beforeOpen: (input) =>
            input.providerSessionId === startingId
              ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
              : Effect.void,
        }),
      ),
    );
  }),
);

it.effect("ProviderSessionManagerV2 withholds device tools while device support is off", () =>
  Effect.gen(function* () {
    const global = yield* runBrowserAccessScenario({
      enableAgentBrowserAccess: false,
      projectOverride: false,
      enableAgentDeviceAccess: true,
      enableDeviceSupport: false,
    });
    assert.isFalse(
      global?.capabilities?.has("device"),
      "global agent device access granted device tools with device support off",
    );
    const project = yield* runBrowserAccessScenario({
      enableAgentBrowserAccess: false,
      projectOverride: false,
      deviceOverride: true,
      enableDeviceSupport: false,
    });
    assert.isFalse(
      project?.capabilities?.has("device"),
      "project agent device access granted device tools with device support off",
    );
    const missingProject = yield* runBrowserAccessScenario({
      enableAgentBrowserAccess: false,
      projectOverride: false,
      enableAgentDeviceAccess: true,
      enableDeviceSupport: false,
      projectExists: false,
    });
    assert.isFalse(
      missingProject?.capabilities?.has("device"),
      "agent device access granted device tools with device support off for a missing project",
    );
  }),
);

// regression: #49432 the four-hour idle pin cap killed background work that dies with its process
it.effect(
  "ProviderSessionManagerV2 defers idle release while an attached thread has a listening agent server, and releases on stop or detach",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const listeningThreads = yield* Ref.make<ReadonlySet<ThreadId>>(new Set());
      const probes = yield* Queue.unbounded<boolean>();
      const eventStreamsEnded = yield* Queue.unbounded<ProviderSessionId>();
      const portDiscoveryLayer = PortScanner.layerTestWith({
        hasAgentServerForThreads: (threadIds) =>
          Ref.get(listeningThreads).pipe(
            Effect.map((active) => [...threadIds].some((id) => active.has(id))),
            Effect.tap((found) => Queue.offer(probes, found)),
          ),
      });

      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const projectId = yield* idAllocator.allocate.project({
          fixtureName: "provider-session-manager-dev-server-pin",
        });
        const threadId = yield* idAllocator.allocate.thread({
          fixtureName: "provider-session-manager-dev-server-pin",
          projectId,
        });
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        yield* Ref.set(listeningThreads, new Set([threadId]));
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });

        const nextIdleCheck = TestClock.adjust("1 minute").pipe(
          Effect.andThen(
            Effect.raceFirst(
              Queue.take(probes).pipe(Effect.as("probed" as const)),
              Queue.take(eventStreamsEnded).pipe(Effect.as("released" as const)),
            ),
          ),
        );

        // Stays alive across idle checks even past maxIdlePinMs while the dev server listens.
        for (let minute = 0; minute < 5; minute += 1) {
          assert.equal(yield* nextIdleCheck, "probed");
        }
        assert.isTrue(yield* manager.isLive(providerSessionId));
        assert.equal((yield* Ref.get(state)).closeCount, 0);

        // Once the dev server stops, the next idle check releases the session.
        yield* Ref.set(listeningThreads, new Set());
        assert.equal(yield* nextIdleCheck, "probed");
        assert.equal(yield* Queue.take(eventStreamsEnded), providerSessionId);
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.equal((yield* Ref.get(state)).closeCount, 1);

        // Explicit detach (settle/archive) still releases immediately even while a server listens.
        yield* Ref.set(listeningThreads, new Set([threadId]));
        yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
        assert.isTrue(yield* manager.isLive(providerSessionId));
        yield* manager.detach({ providerSessionId, threadId, detail: "Thread settled." });
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.equal((yield* Ref.get(state)).closeCount, 2);
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            capabilities: ExclusiveCapabilities,
            idleTimeoutMs: 60_000,
            maxIdlePinMs: 2 * 60_000,
            backgroundTasksEndWithProcess: false,
            eventStreamsEnded,
            portDiscoveryLayer,
          }),
        ),
        Effect.scoped,
      );
    }),
);

it.effect("ProviderSessionManagerV2 refreshes a pinned idle session on command_output.delta", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const probes = yield* Queue.unbounded<boolean>();
    const appended = yield* Queue.unbounded<string>();
    const eventStreamsEnded = yield* Queue.unbounded<ProviderSessionId>();
    const hasPendingBackgroundWork = Queue.offer(probes, true).pipe(Effect.as(true));
    const commandOutputLayer = Layer.succeed(CommandOutputHub.CommandOutputHub, {
      append: ({ chunk }) => Queue.offer(appended, chunk).pipe(Effect.asVoid),
      finish: () => Effect.void,
      subscribe: () => Stream.empty,
      withLiveOutput: Effect.succeed,
    });

    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const now = yield* DateTime.now;
      const projectId = yield* idAllocator.allocate.project({
        fixtureName: "provider-session-manager-delta-pin",
      });
      const threadId = yield* idAllocator.allocate.thread({
        fixtureName: "provider-session-manager-delta-pin",
        projectId,
      });
      const providerSessionId = yield* idAllocator.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId,
      });
      const itemId = idAllocator.derive.turnItemFromProviderItem({
        driver: CODEX_DRIVER,
        nativeItemId: "sh_long",
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      yield* manager.open({ threadId, providerSessionId, modelSelection, runtimePolicy });
      const events = (yield* Ref.get(state)).eventQueues.get(String(providerSessionId))!;
      const emitDelta = (chunk: string) =>
        Queue.offer(events, {
          type: "command_output.delta",
          driver: CODEX_DRIVER,
          threadId,
          itemId,
          chunk,
        }).pipe(Effect.andThen(Queue.take(appended)));
      const nextIdleCheck = TestClock.adjust("1 minute").pipe(
        Effect.andThen(
          Effect.raceFirst(
            Queue.take(probes).pipe(Effect.as("probed" as const)),
            Queue.take(eventStreamsEnded).pipe(Effect.as("released" as const)),
          ),
        ),
      );

      // Delta output refreshes a pinned idle session so active background shells stay live past maxIdlePinMs.
      for (const chunk of ["step 1\n", "step 2\n", "step 3\n"]) {
        assert.equal(yield* nextIdleCheck, "probed");
        assert.equal(yield* emitDelta(chunk), chunk);
      }
      assert.isTrue(yield* manager.isLive(providerSessionId));

      // Once silent for maxIdlePinMs, the pin expires and releases the session.
      assert.equal(yield* nextIdleCheck, "probed");
      assert.equal(yield* nextIdleCheck, "probed");
      assert.equal(yield* nextIdleCheck, "probed");
      assert.equal(yield* Queue.take(eventStreamsEnded), providerSessionId);
      assert.isFalse(yield* manager.isLive(providerSessionId));
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          capabilities: ExclusiveCapabilities,
          idleTimeoutMs: 60_000,
          maxIdlePinMs: 2 * 60_000,
          backgroundTasksEndWithProcess: false,
          hasPendingBackgroundWork,
          eventStreamsEnded,
          commandOutputLayer,
        }),
      ),
      Effect.scoped,
    );
  }),
);

it.effect(
  "ProviderSessionManagerV2 archives a delivered delegated child only once across parent detaches",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const unloads = yield* Queue.unbounded<string>();
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const parentThreadId = ThreadId.make("thread-provider-session-manager-archive-once-parent");
        const parentRunId = idAllocator.derive.run({ threadId: parentThreadId, ordinal: 1 });
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        const childThreadId = ThreadId.make("thread-provider-session-manager-archive-once-child");
        const childRunId = idAllocator.derive.run({ threadId: childThreadId, ordinal: 1 });
        const taskId = idAllocator.derive.rootNode({ runId: childRunId });
        const forkThreadId = ThreadId.make("thread-provider-session-manager-archive-once-fork");
        const childProviderThread = makeProviderThread({
          idAllocator,
          threadId: childThreadId,
          providerSessionId,
          now,
          nativeThreadId: "native-archive-once-child",
        });
        const childCreated = yield* makeThreadCreatedEvent({
          idAllocator,
          threadId: childThreadId,
          now,
          delegatedBy: parentThreadId,
        });
        yield* eventSink.write({
          events: [
            yield* makeThreadCreatedEvent({ idAllocator, threadId: parentThreadId, now }),
            {
              ...childCreated,
              payload: { ...childCreated.payload, forkedFrom: { type: "node", nodeId: taskId } },
            },
            yield* makeThreadCreatedEvent({ idAllocator, threadId: forkThreadId, now }),
            {
              id: yield* idAllocator.allocate.event({ threadId: childThreadId }),
              type: "provider-thread.updated",
              threadId: childThreadId,
              occurredAt: now,
              payload: childProviderThread,
            },
            {
              id: yield* idAllocator.allocate.event({ threadId: parentThreadId }),
              type: "subagent.updated",
              threadId: parentThreadId,
              nodeId: taskId,
              providerInstanceId: modelSelection.instanceId,
              occurredAt: now,
              payload: {
                id: taskId,
                threadId: parentThreadId,
                runId: parentRunId,
                parentNodeId: idAllocator.derive.rootNode({ runId: parentRunId }),
                origin: "app_owned",
                createdBy: "agent",
                driver: CODEX_DRIVER,
                providerInstanceId: modelSelection.instanceId,
                providerThreadId: childProviderThread.id,
                childThreadId,
                nativeTaskRef: null,
                prompt: "Delegated work",
                title: null,
                model: null,
                completionDelivery: { state: "delivered", observedByRunId: null },
                status: "completed",
                result: "Done.",
                startedAt: now,
                completedAt: now,
                updatedAt: now,
              },
            },
          ],
        });

        // Each parent detach (settle, release, handoff) walks the parent's delegated children.
        const archivesOfChild = Effect.gen(function* () {
          yield* manager.open({
            threadId: parentThreadId,
            providerSessionId,
            modelSelection,
            runtimePolicy,
          });
          yield* manager.detach({ providerSessionId, threadId: parentThreadId });
          return (yield* Queue.clear(unloads)).filter(
            (unload) => unload === "archive:native-archive-once-child",
          ).length;
        });
        assert.equal(yield* archivesOfChild, 1);
        // Codex already moved the rollout to archived_sessions; a second
        // thread/archive fails with "no rollout found for thread id".
        assert.equal(yield* archivesOfChild, 0);

        // A native fork of the archived child unarchives it; the next detach archives it again.
        const session = yield* manager.open({
          threadId: forkThreadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* session.forkThread({
          sourceProviderThread: childProviderThread,
          targetThreadId: forkThreadId,
        });
        assert.equal(yield* archivesOfChild, 1);
        assert.equal(yield* archivesOfChild, 0);
      }).pipe(Effect.provide(layerTest({ state, idleTimeoutMs: 1000, unloads })), Effect.scoped);
    }),
);

it.effect(
  "ProviderSessionManagerV2 marks a shared session stopped after its last thread idle-unloads",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      const unloads = yield* Queue.unbounded<string>();
      const deferOnce = yield* Ref.make(true);
      const releaseRecorded = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const eventStore = yield* EventStore.EventStoreV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-provider-session-manager-shared-idle-stop");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        const providerThread = makeProviderThread({
          idAllocator,
          threadId,
          providerSessionId,
          now,
          nativeThreadId: "native-shared-idle-stop",
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* runtime.resumeThread({ providerThread });
        yield* manager.holdForTurnStart(
          { providerSessionId, providerThreadId: providerThread.id, runOrdinal: 1 },
          Effect.void,
        );
        const liveStart = yield* projectionStore.getThreadProjection(threadId);
        const liveStartSequence = yield* eventStore.latestSequence({ threadId });
        yield* TestClock.adjust("1 second");
        assert.equal(yield* Queue.take(unloads), "unload:native-shared-idle-stop");
        assert.isTrue(yield* manager.isLive(providerSessionId));
        assert.deepEqual(yield* projectionStore.getRecoveryThreadIds("runtime"), [threadId]);
        yield* TestClock.adjust("1 second");
        assert.equal(yield* Queue.take(unloads), "close");
        assert.isFalse(yield* manager.isLive(providerSessionId));
        yield* Deferred.await(releaseRecorded);
        assert.deepEqual(yield* projectionStore.getRecoveryThreadIds("runtime"), []);
        const liveEvents = yield* eventStore
          .read({ threadId, afterSequence: liveStartSequence })
          .pipe(Stream.runCollect);
        const live = liveEvents.reduce<typeof liveStart | null>(
          (projection, stored) => applyOrchestrationV2ProjectionEvent(projection, stored.event),
          liveStart,
        );
        assert.deepEqual(
          live?.providerSessions,
          (yield* projectionStore.getThreadProjection(threadId)).providerSessions,
        );
        assert.deepEqual(live?.providerSessions, []);
      }).pipe(
        Effect.provide(
          layerTest({
            state,
            idleTimeoutMs: 1000,
            unloads,
            hasPendingBackgroundWork: Ref.getAndSet(deferOnce, false),
            releaseRecorded,
          }),
        ),
        Effect.scoped,
      );
    }),
);

it.effect(
  "ProviderSessionManagerV2 marks a shared session stopped after its last thread detaches",
  () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const eventStore = yield* EventStore.EventStoreV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread-provider-session-manager-shared-detach-stop");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        yield* eventSink.write({
          events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
        });
        const runtime = yield* manager.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* runtime.resumeThread({
          providerThread: makeProviderThread({
            idAllocator,
            threadId,
            providerSessionId,
            now,
            nativeThreadId: "native-shared-detach-stop",
          }),
        });
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId, providerSessionId }),
              type: "provider-session.detached",
              threadId,
              driver: runtime.driver,
              providerInstanceId: runtime.instanceId,
              occurredAt: now,
              payload: { providerSessionId, detachedAt: now, reason: "client-requested" },
            },
          ],
        });
        yield* manager.detach({ providerSessionId, threadId });
        assert.isTrue(yield* manager.isLive(providerSessionId));
        yield* manager.release({ providerSessionId, reason: "manual_shutdown" });
        assert.isFalse(yield* manager.isLive(providerSessionId));
        assert.deepEqual(yield* projectionStore.getRecoveryThreadIds("runtime"), []);
        assert.deepEqual(
          (yield* projectionStore.getThreadProjection(threadId)).providerSessions,
          [],
        );
        const events = yield* eventStore.read({ threadId }).pipe(Stream.runCollect);
        assert.notInclude(
          events.flatMap(({ event }) =>
            event.type === "provider-session.detached" ? [event.payload.reason] : [],
          ),
          "Idle thread unloaded from the shared provider session.",
        );
      }).pipe(Effect.provide(layerTest({ state })), Effect.scoped);
    }),
);

it.effect("ProviderSessionManagerV2 sends the feedback mode with every turn it submits", () =>
  Effect.gen(function* () {
    const state = yield* Ref.make(emptyState);
    const feedbackModes: Array<string | undefined> = [];
    yield* Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread-provider-session-manager-feedback-mode");
      const providerSessionId = idAllocator.derive.providerSession({
        providerInstanceId: modelSelection.instanceId,
      });
      yield* eventSink.write({
        events: [yield* makeThreadCreatedEvent({ idAllocator, threadId, now })],
      });
      const runtime = yield* manager.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy,
      });
      const runId = idAllocator.derive.run({ threadId, ordinal: 1 });
      const messageId = yield* idAllocator.allocate.message({ threadId, ordinal: 1 });
      const turn = {
        appThread: (yield* projectionStore.getThreadProjection(threadId)).thread,
        threadId,
        runId,
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: idAllocator.derive.runAttempt({ runId, attemptOrdinal: 1 }),
        rootNodeId: idAllocator.derive.rootNode({ runId }),
        providerThread: makeProviderThread({ idAllocator, threadId, providerSessionId, now }),
        modelSelection,
        runtimePolicy,
      };
      const message = {
        createdBy: "user",
        creationSource: "web",
        messageId,
        text: "start",
        attachments: [],
      } as const;
      yield* runtime.startTurn({ ...turn, message });
      yield* runtime.resumeTurn!({ ...turn, messageId });
      yield* runtime.compactThread!({ ...turn, message });
      assert.deepEqual(feedbackModes, ["auto", "auto", "auto"]);
    }).pipe(
      Effect.provide(
        layerTest({
          state,
          feedbackModes,
          serverSettingsLayer: ServerSettings.layerTest({ agentFeedback: { mode: "auto" } }),
        }),
      ),
      Effect.scoped,
    );
  }),
);
