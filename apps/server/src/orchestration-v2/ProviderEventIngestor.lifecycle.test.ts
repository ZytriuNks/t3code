import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as ThreadLifecycleGuard from "./ThreadLifecycleGuard.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";

// These fixtures originate at revision zero; never derive their source at callback time.
function fixtureIngestor(delegate: ProviderEventIngestor.ProviderEventIngestorV2["Service"]) {
  return {
    ...delegate,
    ingestNormalized: (
      input: Omit<Parameters<typeof delegate.ingestNormalized>[0], "lifecycleGuard"> &
        Pick<ProviderEventIngestor.ProviderEventIngestInput, "lifecycleGuard">,
    ) =>
      delegate.ingestNormalized({
        ...input,
        lifecycleGuard: input.lifecycleGuard ?? { threadId: input.threadId, lifecycleRevision: 0 },
      }),
  };
}

const layerTestDatabase = SqlitePersistence.layerMemory;
const layerTestStores = Layer.merge(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
).pipe(Layer.provide(layerTestDatabase));

const layerTestEventSink = EventSink.layer.pipe(
  Layer.provide(Layer.mergeAll(layerTestStores, layerTestDatabase)),
);

const layerGit = GitVcsDriver.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "ingestor-git-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const makeLayerTest = <E>(ingestorEventSink: Layer.Layer<EventSink.EventSinkV2, E>) =>
  Layer.mergeAll(
    ProviderInstanceRegistry.layerEmpty,
    layerTestDatabase,
    layerTestStores,
    layerTestEventSink,
    IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
    ThreadCommandExecutor.layer,
    layerGit,
    ProviderEventIngestor.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ProviderInstanceRegistry.layerEmpty,
          layerTestStores,
          ingestorEventSink,
          IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
          ThreadCommandExecutor.layer,
          layerGit,
        ),
      ),
    ),
  );
const layerTest = makeLayerTest(layerTestEventSink);
// EventSink reports a lock that outlasted busy_timeout at BEGIN IMMEDIATE this way.
const lockTimeout = new EventSink.EventSinkWriteError({
  eventCount: 1,
  cause: new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: null }) }),
});

/** The ingestor's next sink writes of `events` fail with `errors`, in order; the rest go through. */
const layerFailingWrites = (
  errors: ReadonlyArray<EventSink.EventSinkWriteError>,
  matches: (events: ReadonlyArray<OrchestrationV2DomainEvent>) => boolean = () => true,
) =>
  makeLayerTest(
    Layer.effect(
      EventSink.EventSinkV2,
      Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const pending = [...errors];
        const failNext = <A, R>(
          events: ReadonlyArray<OrchestrationV2DomainEvent>,
          write: Effect.Effect<A, EventSink.EventSinkV2Error, R>,
        ) => Effect.suspend(() => (matches(events) ? (pending.shift() ?? write) : write));
        return EventSink.EventSinkV2.of({
          ...eventSink,
          write: (input) => failNext(input.events, eventSink.write(input)),
          writeIfRunCurrent: (input) => failNext(input.events, eventSink.writeIfRunCurrent(input)),
          writeIfProviderThreadOwner: (input) =>
            failNext(input.events, eventSink.writeIfProviderThreadOwner(input)),
        });
      }),
    ).pipe(Layer.provide(layerTestEventSink)),
  );

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function threadCreatedEvent(
  now: DateTime.Utc,
): Effect.Effect<
  Extract<OrchestrationV2DomainEvent, { type: "thread.created" }>,
  IdAllocator.IdAllocatorV2Error,
  IdAllocator.IdAllocatorV2
> {
  return Effect.gen(function* () {
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const projectId = yield* idAllocator.allocate.project({
      fixtureName: "provider-event-ingestor",
    });
    const threadId = yield* idAllocator.allocate.thread({
      fixtureName: "provider-event-ingestor",
      projectId,
    });
    const providerThreadId = idAllocator.derive.providerThread({
      driver: CODEX_DRIVER,
      nativeThreadId: "native-thread",
    });
    const thread: OrchestrationV2AppThread = {
      lifecycleRevision: 0,
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId,
      title: "Provider event ingestor",
      providerInstanceId: modelSelection.instanceId,
      modelSelection: modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      branchPullRequest: null,
      activeOrderKey: null,
      activeProviderThreadId: providerThreadId,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    };

    return {
      id: yield* idAllocator.allocate.event({ threadId }),
      type: "thread.created",
      threadId,
      occurredAt: now,
      payload: thread,
    };
  });
}

const layer = it.layer(layerTest);

const seedRestartAcknowledgement = Effect.fn("test.seedRestartAcknowledgement")(function* (
  transition: "replace" | "detach" | "reuse" = "replace",
) {
  const sink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const now = yield* DateTime.now;
  const parentEvent = yield* threadCreatedEvent(now);
  const created = yield* threadCreatedEvent(now);
  const threadId = created.threadId;
  const child = {
    ...created,
    payload: {
      ...created.payload,
      lineage: {
        parentThreadId: parentEvent.threadId,
        relationshipToParent: "subagent" as const,
        rootThreadId: parentEvent.threadId,
      },
    },
  };
  yield* sink.write({
    events: [
      { ...parentEvent, payload: { ...parentEvent.payload, projectId: child.payload.projectId } },
      child,
    ],
  });
  const source = ThreadLifecycleGuard.lifecycleSourceForPath([
    { id: parentEvent.threadId, lifecycleRevision: 0 },
    { id: threadId, lifecycleRevision: 0 },
  ]);
  const runId = RunId.make(`${threadId}:run`);
  const oldAttemptId = RunAttemptId.make(`${runId}:1`);
  const nextAttemptId = RunAttemptId.make(`${runId}:2`);
  const nodeId = NodeId.make(`${runId}:root:1`);
  const providerSessionId = ProviderSessionId.make(`${threadId}:session:1`);
  const providerThreadId = ids.derive.providerThread({
    driver: CODEX_DRIVER,
    nativeThreadId: `${threadId}:native`,
  });
  const providerTurn: OrchestrationV2ProviderTurn = {
    id: ProviderTurnId.make(`${threadId}:turn:1`),
    providerThreadId,
    runAttemptId: oldAttemptId,
    nodeId,
    nativeTurnRef: null,
    ordinal: 1,
    status: "running",
    startedAt: now,
    completedAt: null,
  };
  const oldThread: OrchestrationV2ProviderThread = {
    id: providerThreadId,
    driver: CODEX_DRIVER,
    providerInstanceId: modelSelection.instanceId,
    providerSessionId,
    appThreadId: threadId,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "active",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
  };
  const oldRun: OrchestrationV2Run = {
    id: runId,
    threadId,
    ordinal: 1,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    providerThreadId,
    rootNodeId: nodeId,
    userMessageId: MessageId.make(`${runId}:message`),
    activeAttemptId: oldAttemptId,
    lifecycleRevision: source.lifecycleRevision,
    lifecycleSourceToken: source.sourceToken,
    status: "running",
    requestedAt: now,
    startedAt: now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const oldAttempt: OrchestrationV2RunAttempt = {
    id: oldAttemptId,
    runId,
    attemptOrdinal: 1,
    rootNodeId: nodeId,
    providerInstanceId: modelSelection.instanceId,
    providerThreadId,
    providerTurnId: null,
    reason: "initial",
    status: "running",
    startedAt: now,
    completedAt: null,
  };
  const initial: Array<OrchestrationV2DomainEvent> = [];
  for (const event of [
    { type: "provider-thread.updated" as const, payload: oldThread },
    { type: "run.created" as const, payload: oldRun },
    { type: "run-attempt.created" as const, payload: oldAttempt },
    { type: "provider-turn.updated" as const, payload: providerTurn },
  ])
    initial.push({
      id: yield* ids.allocate.event({ threadId }),
      threadId,
      occurredAt: now,
      ...event,
    });
  yield* sink.write({ events: initial });
  const replacement = {
    ...oldThread,
    id:
      transition === "detach"
        ? ids.derive.providerThread({
            driver: CODEX_DRIVER,
            nativeThreadId: `${threadId}:replacement`,
          })
        : providerThreadId,
    providerSessionId:
      transition === "reuse" ? providerSessionId : ProviderSessionId.make(`${threadId}:session:2`),
    status: "not_loaded" as const,
  };
  const run = {
    ...oldRun,
    providerThreadId: replacement.id,
    activeAttemptId: nextAttemptId,
    rootNodeId: NodeId.make(`${runId}:root:2`),
    status: "starting" as const,
  };
  const nextAttempt = {
    ...oldAttempt,
    id: nextAttemptId,
    attemptOrdinal: 2,
    rootNodeId: run.rootNodeId,
    providerThreadId: replacement.id,
    providerTurnId: null,
    reason: "steering_restart" as const,
    status: "pending" as const,
    startedAt: null,
  };
  const commandId = CommandId.make(`${threadId}:restart`);
  const events: Array<OrchestrationV2DomainEvent> = [];
  for (const event of [
    {
      type: "run-attempt.updated" as const,
      payload: { ...oldAttempt, status: "superseded" as const, completedAt: now },
    },
    ...(transition === "reuse"
      ? []
      : [{ type: "provider-thread.updated" as const, payload: replacement }]),
    { type: "run.updated" as const, payload: run },
    { type: "run-attempt.created" as const, payload: nextAttempt },
  ])
    events.push({
      id: yield* ids.allocate.event({ threadId }),
      threadId,
      occurredAt: now,
      ...event,
    });
  const effect: EffectOutbox.PendingOrchestrationEffectV2 = {
    id: `${commandId}:effect`,
    threadId,
    commandId,
    request: {
      type: "provider-turn.restart",
      providerSessionId,
      providerThreadId,
      providerTurnId: providerTurn.id,
      interruptedAttemptId: oldAttemptId,
      runId,
      ...(transition === "replace"
        ? {
            sessionTransition: {
              type: "replace",
              replacementProviderSessionId: replacement.providerSessionId!,
            },
          }
        : transition === "detach"
          ? { sessionTransition: { type: "detach" } }
          : {}),
    },
  };
  yield* sink.commitCommand({
    lifecycleGuard: source,
    commandId,
    commandType: "message.dispatch",
    threadId,
    acceptedAt: now,
    events,
    effects: [effect],
  });
  return {
    parentEvent,
    child,
    source,
    now,
    run,
    oldAttempt,
    nextAttempt,
    oldThread,
    replacement,
    effect,
    input: {
      lifecycleGuard: { ...source, runId, attemptId: oldAttemptId },
      providerSessionId,
      providerInstanceId: modelSelection.instanceId,
      threadId,
      runId,
      nodeId,
      event: {
        type: "provider_turn.updated" as const,
        driver: CODEX_DRIVER,
        providerTurn: { ...providerTurn, status: "interrupted" as const, completedAt: now },
      },
    },
  };
});

it.effect.each([
  "run",
  "guard run",
  "missing run",
  "attempt",
  "missing attempt",
  "turn attempt",
  "missing turn attempt",
  "provider thread",
  "turn",
  "node",
  "session",
  "guard session",
  "provider instance",
  "driver",
  "thread",
  "revision",
  "source",
  "missing source",
  "ordinary activity",
] as const)("rejects restarted terminal acknowledgement with wrong %s", (invalid) =>
  Effect.gen(function* () {
    const fixture = yield* seedRestartAcknowledgement();
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const before = yield* projections.getThreadProjection(fixture.input.threadId);
    const sequence = yield* sink.latestSequence();
    const offered = fixture.input;
    const event = offered.event;
    let input: Parameters<typeof ingestor.ingestNormalized>[0] = offered;
    switch (invalid) {
      case "run":
        input = { ...offered, runId: RunId.make("wrong") };
        break;
      case "guard run":
        input = {
          ...offered,
          lifecycleGuard: { ...offered.lifecycleGuard, runId: RunId.make("wrong") },
        };
        break;
      case "missing run":
        input = {
          ...offered,
          lifecycleGuard: { ...fixture.source, attemptId: fixture.oldAttempt.id },
        };
        break;
      case "attempt":
        input = {
          ...offered,
          lifecycleGuard: { ...offered.lifecycleGuard, attemptId: RunAttemptId.make("wrong") },
        };
        break;
      case "missing attempt":
        input = {
          ...offered,
          lifecycleGuard: {
            ...fixture.source,
            runId: offered.runId,
            providerSessionId: offered.providerSessionId,
          },
        };
        break;
      case "turn attempt":
        input = {
          ...offered,
          event: {
            ...event,
            providerTurn: { ...event.providerTurn, runAttemptId: fixture.nextAttempt.id },
          },
        };
        break;
      case "missing turn attempt":
        input = {
          ...offered,
          event: { ...event, providerTurn: { ...event.providerTurn, runAttemptId: null } },
        };
        break;
      case "provider thread":
        input = {
          ...offered,
          event: {
            ...event,
            providerTurn: {
              ...event.providerTurn,
              providerThreadId: (fixture.oldThread.id + ":wrong") as ProviderThreadId,
            },
          },
        };
        break;
      case "turn":
        input = {
          ...offered,
          event: {
            ...event,
            providerTurn: { ...event.providerTurn, id: ProviderTurnId.make("wrong") },
          },
        };
        break;
      case "node":
        input = {
          ...offered,
          event: {
            ...event,
            providerTurn: { ...event.providerTurn, nodeId: fixture.nextAttempt.rootNodeId },
          },
        };
        break;
      case "session":
        input = { ...offered, providerSessionId: fixture.replacement.providerSessionId! };
        break;
      case "guard session":
        input = {
          ...offered,
          lifecycleGuard: {
            ...offered.lifecycleGuard,
            providerSessionId: fixture.replacement.providerSessionId!,
          },
        };
        break;
      case "provider instance":
        input = { ...offered, providerInstanceId: ProviderInstanceId.make("wrong") };
        break;
      case "driver":
        input = { ...offered, event: { ...event, driver: ProviderDriverKind.make("claude") } };
        break;
      case "thread":
        input = { ...offered, event: { ...event, threadId: fixture.parentEvent.threadId } };
        break;
      case "revision":
        input = {
          ...offered,
          lifecycleGuard: { ...offered.lifecycleGuard, lifecycleRevision: 1 },
        };
        break;
      case "source":
        input = {
          ...offered,
          lifecycleGuard: { ...offered.lifecycleGuard, sourceToken: "wrong" },
        };
        break;
      case "missing source":
        input = {
          ...offered,
          lifecycleGuard: {
            threadId: offered.threadId,
            lifecycleRevision: 0,
            runId: offered.runId,
            attemptId: fixture.oldAttempt.id,
          },
        };
        break;
      case "ordinary activity":
        input = {
          ...offered,
          event: {
            ...event,
            providerTurn: { ...event.providerTurn, status: "running", completedAt: null },
          },
        };
        break;
    }
    assert.isEmpty(yield* ingestor.ingestNormalized(input));
    assert.equal(yield* sink.latestSequence(), sequence);
    assert.deepEqual(yield* projections.getThreadProjection(offered.threadId), before);
  }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect.each([
  "missing restart",
  "cancelled restart",
  "failed restart",
  "settled restart",
  "restart run",
  "restart attempt",
  "restart provider thread",
  "restart turn",
  "restart session",
  "restart replacement session",
  "restart transition",
  "restart command",
  "replacement intent",
  "replacement attempt",
  "replacement session",
  "replacement root",
  "provider thread owner",
  "run source",
  "thread revision",
  "ancestor revision",
  "ownership path",
  "archived thread",
  "deleted thread",
  "tombstoned thread",
  "archived ancestor",
  "deleted ancestor",
  "tombstoned ancestor",
] as const)(
  "rechecks restarted terminal acknowledgement after %s changes before commit",
  (changed) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* seedRestartAcknowledgement();
        const sink = yield* EventSink.EventSinkV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const sql = yield* SqlClient.SqlClient;
        const normalized = yield* Deferred.make<void>();
        const releaseWrite = yield* Deferred.make<void>();
        const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2.pipe(
          Effect.provide(Layer.fresh(ProviderEventIngestor.layer)),
          Effect.provideService(EventSink.EventSinkV2, {
            ...sink,
            write: (input) =>
              Deferred.succeed(normalized, undefined).pipe(
                Effect.andThen(Deferred.await(releaseWrite)),
                Effect.andThen(sink.write(input)),
              ),
          }),
        );
        const late = yield* ingestor.ingestNormalized(fixture.input).pipe(Effect.forkScoped);
        yield* Deferred.await(normalized);
        const threadId = fixture.input.threadId;
        switch (changed) {
          case "missing restart":
            yield* sql`DELETE FROM orchestration_v2_effect_outbox WHERE effect_id = ${fixture.effect.id}`;
            break;
          case "cancelled restart":
          case "failed restart":
          case "settled restart": {
            const status =
              changed === "cancelled restart"
                ? "cancelled"
                : changed === "failed restart"
                  ? "failed"
                  : "succeeded";
            yield* sql`UPDATE orchestration_v2_effect_outbox SET status = ${status} WHERE effect_id = ${fixture.effect.id}`;
            break;
          }
          case "restart run":
          case "restart attempt":
          case "restart provider thread":
          case "restart turn":
          case "restart session": {
            const key = {
              "restart run": "$.runId",
              "restart attempt": "$.interruptedAttemptId",
              "restart provider thread": "$.providerThreadId",
              "restart turn": "$.providerTurnId",
              "restart session": "$.providerSessionId",
            }[changed];
            yield* sql`UPDATE orchestration_v2_effect_outbox SET payload_json = json_set(payload_json, ${key}, 'wrong') WHERE effect_id = ${fixture.effect.id}`;
            break;
          }
          case "restart replacement session":
            yield* sql`UPDATE orchestration_v2_effect_outbox SET payload_json = json_set(payload_json, '$.sessionTransition.replacementProviderSessionId', 'wrong') WHERE effect_id = ${fixture.effect.id}`;
            break;
          case "restart transition":
            yield* sql`UPDATE orchestration_v2_effect_outbox SET payload_json = json_set(payload_json, '$.sessionTransition.type', 'detach') WHERE effect_id = ${fixture.effect.id}`;
            break;
          case "restart command":
            yield* sql`UPDATE orchestration_v2_effect_outbox SET command_id = 'wrong' WHERE effect_id = ${fixture.effect.id}`;
            break;
          case "replacement intent":
            yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = json_set(payload_json, '$.activeAttemptId', 'superseding-attempt') WHERE run_id = ${fixture.run.id}`;
            break;
          case "replacement attempt":
            yield* sql`UPDATE orchestration_v2_projection_run_attempts SET status = 'superseded', payload_json = json_set(payload_json, '$.status', 'superseded') WHERE attempt_id = ${fixture.nextAttempt.id}`;
            break;
          case "replacement session":
            yield* sql`UPDATE orchestration_v2_projection_provider_threads SET payload_json = json_set(payload_json, '$.providerSessionId', 'wrong') WHERE provider_thread_id = ${fixture.replacement.id}`;
            break;
          case "replacement root":
            yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = json_set(payload_json, '$.rootNodeId', 'wrong') WHERE run_id = ${fixture.run.id}`;
            break;
          case "provider thread owner":
            yield* sql`UPDATE orchestration_v2_projection_provider_threads SET last_run_ordinal = 2, payload_json = json_set(payload_json, '$.lastRunOrdinal', 2) WHERE provider_thread_id = ${fixture.replacement.id}`;
            break;
          case "run source":
            yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = json_set(payload_json, '$.lifecycleSourceToken', 'wrong') WHERE run_id = ${fixture.run.id}`;
            break;
          case "thread revision":
          case "ancestor revision": {
            const target = changed === "thread revision" ? threadId : fixture.parentEvent.threadId;
            yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = json_set(payload_json, '$.lifecycleRevision', 1) WHERE thread_id = ${target}`;
            break;
          }
          case "ownership path":
            yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = json_set(payload_json, '$.lineage.parentThreadId', NULL, '$.lineage.relationshipToParent', NULL) WHERE thread_id = ${threadId}`;
            break;
          case "archived thread":
          case "archived ancestor": {
            const target = changed === "archived thread" ? threadId : fixture.parentEvent.threadId;
            yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = ${DateTime.formatIso(fixture.now)} WHERE thread_id = ${target}`;
            break;
          }
          case "deleted thread":
          case "deleted ancestor": {
            const target = changed === "deleted thread" ? threadId : fixture.parentEvent.threadId;
            yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = ${DateTime.formatIso(fixture.now)} WHERE thread_id = ${target}`;
            break;
          }
          case "tombstoned thread":
          case "tombstoned ancestor": {
            const target =
              changed === "tombstoned thread" ? threadId : fixture.parentEvent.threadId;
            yield* sql`INSERT INTO orchestration_v2_thread_deletions (thread_id, project_id, parent_thread_id, operation_root_thread_id, deleted_at, command_id, scope, payload_json) VALUES (${target}, ${fixture.child.payload.projectId}, NULL, ${target}, ${DateTime.formatIso(fixture.now)}, 'delete', 't3_only', '{}')`;
            break;
          }
        }
        const sequence = yield* sink.latestSequence();
        yield* Deferred.succeed(releaseWrite, undefined);
        assert.isEmpty(yield* Fiber.join(late));
        assert.equal(yield* sink.latestSequence(), sequence);
        const projection = yield* projections.getThreadProjection(threadId);
        assert.equal(projection.providerTurns[0]?.status, "running");
        assert.equal(projection.attempts[0]?.status, "superseded");
      }),
    ).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect.each(["completed", "interrupted", "failed", "cancelled"] as const)(
  "acknowledges only the exact restarted old turn (%s) without restoring its idle binding",
  (status) =>
    Effect.gen(function* () {
      const fixture = yield* seedRestartAcknowledgement();
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      assert.isEmpty(
        yield* ingestor.ingestNormalized({
          ...fixture.input,
          event: {
            type: "provider_thread.updated",
            driver: CODEX_DRIVER,
            providerThread: { ...fixture.oldThread, status: "idle" },
          },
        }),
      );
      const stored = yield* ingestor.ingestNormalized({
        ...fixture.input,
        event: {
          ...fixture.input.event,
          providerTurn: { ...fixture.input.event.providerTurn, status },
        },
      });
      assert.deepEqual(
        stored.map((entry) => entry.event.type),
        ["provider-turn.updated"],
      );
      const projection = yield* projections.getThreadProjection(fixture.input.threadId);
      assert.equal(projection.providerTurns[0]?.status, status);
      assert.equal(projection.attempts[0]?.status, "superseded");
      assert.deepEqual(projection.attempts[1], fixture.nextAttempt);
      assert.deepEqual(projection.runs[0], fixture.run);
      assert.equal(
        projection.providerThreads[0]?.providerSessionId,
        fixture.replacement.providerSessionId,
      );
      assert.isEmpty(projection.turnItems);
      assert.isEmpty(yield* ingestor.ingestNormalized(fixture.input));
      assert.deepEqual(yield* projections.getThreadProjection(fixture.input.threadId), projection);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect.each(["detach", "reuse"] as const)(
  "acknowledges the exact restarted turn with a %s session transition",
  (transition) =>
    Effect.gen(function* () {
      const fixture = yield* seedRestartAcknowledgement(transition);
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      assert.deepEqual(
        (yield* ingestor.ingestNormalized(fixture.input)).map(({ event }) => event.type),
        ["provider-turn.updated"],
      );
      const projection = yield* projections.getThreadProjection(fixture.input.threadId);
      assert.equal(projection.providerTurns[0]?.status, "interrupted");
      assert.deepEqual(projection.runs[0], fixture.run);
      assert.equal(projection.attempts[0]?.status, "superseded");
      assert.deepEqual(projection.attempts[1], fixture.nextAttempt);
      assert.equal(
        projection.providerThreads.find((thread) => thread.id === fixture.replacement.id)
          ?.providerSessionId,
        fixture.replacement.providerSessionId,
      );
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect("uses a standalone terminal signal only for its matching superseded provider turn", () =>
  Effect.gen(function* () {
    const fixture = yield* seedRestartAcknowledgement();
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const terminal = {
      type: "turn.terminal" as const,
      driver: CODEX_DRIVER,
      providerThreadId: fixture.oldThread.id,
      providerTurnId: fixture.input.event.providerTurn.id,
      runOrdinal: fixture.run.ordinal,
      status: "interrupted" as const,
      failure: null,
      threadDisposition: "reusable" as const,
    };
    assert.isEmpty(
      yield* ingestor.ingestNormalized({
        ...fixture.input,
        event: { ...terminal, providerThreadId: ProviderThreadId.make("different-thread") },
      }),
    );
    assert.isEmpty(
      yield* ingestor.ingestNormalized({
        ...fixture.input,
        providerSessionId: ProviderSessionId.make("different-session"),
        event: terminal,
      }),
    );
    const accepted = yield* ingestor.ingestNormalized({ ...fixture.input, event: terminal });
    assert.deepEqual(
      accepted.map(({ event }) => event.type),
      ["provider-turn.updated"],
    );
    const after = yield* projections.getThreadProjection(fixture.input.threadId);
    assert.equal(after.providerTurns[0]?.status, "interrupted");
    assert.deepEqual(after.runs[0], fixture.run);
    assert.deepEqual(after.attempts[1], fixture.nextAttempt);
    assert.isEmpty(yield* ingestor.ingestNormalized({ ...fixture.input, event: terminal }));
  }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect.each(["pending", "succeeded"] as const)(
  "a cancelled restart requires the matching %s Stop to acknowledge the superseded turn",
  (status) =>
    Effect.gen(function* () {
      const fixture = yield* seedRestartAcknowledgement("reuse");
      const { input, run, nextAttempt, now } = fixture;
      const sink = yield* EventSink.EventSinkV2;
      const sql = yield* SqlClient.SqlClient;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const stopId = CommandId.make("stop:interrupt-command");
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const restart = yield* outbox.claimNext({ workerId: "soft-interrupt" });
      assert.equal(restart._tag === "Some" && restart.value.id, fixture.effect.id);
      const common = { threadId: input.threadId, runId: run.id, occurredAt: now };
      yield* sink.commitCommand({
        commandId: stopId,
        threadId: input.threadId,
        commandType: "run.interrupt",
        acceptedAt: now,
        cancelUnsettledEffects: {
          effectTypes: ["provider-turn.restart"],
          reason: "Stop during restart",
        },
        events: [
          {
            ...common,
            type: "run.updated",
            id: EventId.make("stop:run"),
            payload: { ...run, status: "interrupted", completedAt: now },
          },
          {
            ...common,
            type: "run-attempt.updated",
            id: EventId.make("stop:attempt"),
            payload: { ...nextAttempt, status: "interrupted", completedAt: now },
          },
        ],
        effects: [
          {
            id: "stop:interrupt",
            threadId: input.threadId,
            commandId: stopId,
            request: {
              type: "provider-turn.interrupt",
              providerSessionId: input.providerSessionId,
              providerThreadId: fixture.oldThread.id,
              providerTurnId: ProviderTurnId.make("another-turn"),
            },
          },
        ],
      });
      if (status === "succeeded") {
        const stop = yield* outbox.claimNext({ workerId: "hard-stop" });
        assert.equal(stop._tag === "Some" && stop.value.id, "stop:interrupt");
        assert.isTrue(yield* outbox.succeed({ workerId: "hard-stop", effectId: "stop:interrupt" }));
      }
      const sequence = yield* sink.latestSequence();
      assert.isEmpty(yield* ingestor.ingestNormalized(input));
      yield* sql`UPDATE orchestration_v2_effect_outbox SET payload_json=json_set(payload_json,'$.providerTurnId',${input.event.providerTurn.id}), command_id='unrelated' WHERE effect_id='stop:interrupt'`;
      assert.isEmpty(yield* ingestor.ingestNormalized(input));
      assert.equal(yield* sink.latestSequence(), sequence);
      yield* sql`UPDATE orchestration_v2_effect_outbox SET command_id=${stopId} WHERE effect_id='stop:interrupt'`;
      assert.isEmpty(
        yield* ingestor.ingestNormalized({
          ...input,
          providerSessionId: ProviderSessionId.make("wrong-session"),
        }),
      );
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const before = yield* projections.getThreadProjection(input.threadId);
      assert.equal(before.providerTurns[0]?.status, "running");
      assert.deepEqual(
        (yield* ingestor.ingestNormalized(input)).map(({ event }) => event.type),
        ["provider-turn.updated"],
      );
      const after = yield* projections.getThreadProjection(input.threadId);
      assert.equal(after.providerTurns[0]?.status, "interrupted");
      assert.deepEqual(after.runs, before.runs);
      assert.deepEqual(after.attempts, before.attempts);
      assert.isEmpty(yield* ingestor.ingestNormalized(input));
    }).pipe(Effect.provide(Layer.fresh(EffectOutbox.layer.pipe(Layer.provideMerge(layerTest))))),
);

it.effect("keeps old text, tool activity and terminal cleanup fenced during restart", () =>
  Effect.gen(function* () {
    const fixture = yield* seedRestartAcknowledgement();
    const sink = yield* EventSink.EventSinkV2;
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const sequence = yield* sink.latestSequence();
    const base = {
      id: TurnItemId.make(`${fixture.input.threadId}:late`),
      threadId: fixture.input.threadId,
      runId: fixture.run.id,
      nodeId: fixture.oldAttempt.rootNodeId,
      providerThreadId: fixture.oldThread.id,
      providerTurnId: fixture.input.event.providerTurn.id,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 2,
      status: "running" as const,
      title: "Late activity",
      startedAt: fixture.now,
      completedAt: null,
      updatedAt: fixture.now,
    };
    const items: ReadonlyArray<OrchestrationV2TurnItem> = [
      {
        ...base,
        type: "assistant_message",
        messageId: MessageId.make(`${base.id}:message`),
        text: "late text",
        streaming: true,
      },
      { ...base, type: "command_execution", input: "test-command", output: "late output" },
    ];
    for (const turnItem of items) {
      assert.isEmpty(
        yield* ingestor.ingestNormalized({
          ...fixture.input,
          event: { type: "turn_item.updated", driver: CODEX_DRIVER, turnItem },
        }),
      );
    }
    assert.isEmpty(
      yield* sink.write({
        lifecycleGuard: fixture.input.lifecycleGuard,
        lifecyclePurpose: "terminal_cleanup",
        restartTerminalSessionId: fixture.input.providerSessionId,
        events: yield* ingestor.normalize(fixture.input),
      }),
    );
    assert.equal(yield* sink.latestSequence(), sequence);
  }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect(
  "stores only the restarted turn acknowledgement from a batch that also dismisses native input",
  () =>
    Effect.gen(function* () {
      const fixture = yield* seedRestartAcknowledgement();
      const sink = yield* EventSink.EventSinkV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const request: OrchestrationV2RuntimeRequest = {
        id: RuntimeRequestId.make(`${fixture.input.threadId}:pending`),
        nodeId: fixture.oldAttempt.rootNodeId,
        providerTurnId: fixture.input.event.providerTurn.id,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: fixture.input.providerSessionId },
        createdAt: fixture.now,
        resolvedAt: null,
      };
      yield* sink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId: fixture.input.threadId }),
            threadId: fixture.input.threadId,
            type: "runtime-request.updated",
            payload: request,
            occurredAt: fixture.now,
          },
        ],
      });
      assert.lengthOf(yield* ingestor.normalize(fixture.input), 2);
      assert.deepEqual(
        (yield* ingestor.ingestNormalized(fixture.input)).map(({ event }) => event.type),
        ["provider-turn.updated"],
      );
      const projection = yield* projections.getThreadProjection(fixture.input.threadId);
      assert.equal(projection.providerTurns[0]?.status, "interrupted");
      assert.deepEqual(projection.runtimeRequests, [request]);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

it.effect.each(["body", "child", "request"] as const)(
  "lifecycle rejects a late %s commit after archive and immediate restore",
  (kind) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const sink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const created = yield* threadCreatedEvent(now);
      if (created.type !== "thread.created") throw new Error("Expected thread fixture");
      const parent = { ...created.payload, lifecycleRevision: 0 };
      yield* sink.write({ events: [{ ...created, payload: parent }] });
      const childId = yield* ids.allocate.thread({
        fixtureName: `lifecycle-late-${kind}`,
        projectId: parent.projectId,
      });
      const providerSessionId = yield* ids.allocate.providerSession({
        providerInstanceId: modelSelection.instanceId,
        threadId: parent.id,
      });
      const event: ProviderEventIngestor.ProviderEventIngestInput["event"] =
        kind === "child"
          ? {
              type: "app_thread.created",
              driver: CODEX_DRIVER,
              appThread: {
                ...parent,
                id: childId,
                lineage: {
                  parentThreadId: parent.id,
                  rootThreadId: parent.id,
                  relationshipToParent: "subagent",
                },
              },
            }
          : kind === "body"
            ? {
                type: "message.updated",
                driver: CODEX_DRIVER,
                message: {
                  id: MessageId.make("message:lifecycle-late-body"),
                  threadId: parent.id,
                  runId: null,
                  nodeId: null,
                  createdBy: "agent",
                  creationSource: "provider",
                  role: "assistant",
                  text: "Old binding body",
                  attachments: [],
                  streaming: false,
                  createdAt: now,
                  updatedAt: now,
                },
              }
            : {
                type: "runtime_request.updated",
                driver: CODEX_DRIVER,
                threadId: parent.id,
                runtimeRequest: {
                  id: RuntimeRequestId.make("request:lifecycle-late-approval"),
                  nodeId: NodeId.make("node:lifecycle-late-approval"),
                  providerTurnId: null,
                  nativeRequestRef: null,
                  kind: "command",
                  status: "pending",
                  responseCapability: { type: "live", providerSessionId },
                  createdAt: now,
                  resolvedAt: null,
                },
              };
      const beforeCommit = yield* Deferred.make<
        void,
        ProviderEventIngestor.ProviderEventIngestorV2Error
      >();
      const releaseCommit = yield* Deferred.make<void>();
      const gatedSink = EventSink.EventSinkV2.of({
        ...sink,
        write: (input) =>
          Deferred.succeed(beforeCommit, undefined).pipe(
            Effect.andThen(Deferred.await(releaseCommit)),
            Effect.andThen(sink.write(input)),
          ),
      });
      const ingestor = fixtureIngestor(
        yield* ProviderEventIngestor.ProviderEventIngestorV2.pipe(
          Effect.provide(Layer.fresh(ProviderEventIngestor.layer)),
          Effect.provideService(EventSink.EventSinkV2, gatedSink),
        ),
      );
      const input = {
        providerSessionId,
        providerInstanceId: modelSelection.instanceId,
        threadId: parent.id,
        lifecycleGuard: { threadId: parent.id, lifecycleRevision: 0 },
        event,
      };
      const lateWrite = yield* ingestor.ingestNormalized(input).pipe(
        Effect.tapCause((cause) => Deferred.failCause(beforeCommit, cause)),
        Effect.forkScoped,
      );
      yield* Deferred.await(beforeCommit);
      for (const lifecycleRevision of [1, 2]) {
        yield* sink.write({
          events: [
            {
              ...created,
              id: yield* ids.allocate.event({ threadId: parent.id }),
              type: lifecycleRevision === 1 ? "thread.archived" : "thread.unarchived",
              payload: {
                ...parent,
                lifecycleRevision,
                archivedAt: lifecycleRevision === 1 ? now : null,
              },
            },
          ],
        });
      }
      yield* Deferred.succeed(releaseCommit, undefined);
      const stored = yield* Fiber.join(lateWrite);
      const current = yield* projections.getThread(parent.id);
      assert.equal(current.lifecycleRevision, 2);
      assert.equal(current.archivedAt, null);
      assert.deepEqual(stored, []);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
);

layer("Provider lifecycle and model identity", (it) => {
  it.effect(
    "lifecycle rejects provider child metadata after deletion without recreating its saved thread",
    () =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const eventSink = yield* EventSink.EventSinkV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const ingestor = fixtureIngestor(yield* ProviderEventIngestor.ProviderEventIngestorV2);
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const rootEvent = yield* threadCreatedEvent(now);
        if (rootEvent.type !== "thread.created") throw new Error("Expected thread fixture");
        const childThreadId = idAllocator.derive.threadFromProviderThread({
          driver: CODEX_DRIVER,
          nativeThreadId: "workflow-member-metadata",
        });
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId: rootEvent.threadId,
        });
        const offered = {
          ...rootEvent.payload,
          id: childThreadId,
          title: "Inspect checkout",
          activeProviderThreadId: null,
          lineage: {
            parentThreadId: rootEvent.threadId,
            relationshipToParent: "subagent" as const,
            rootThreadId: rootEvent.threadId,
          },
        };
        const ingest = (appThread: OrchestrationV2AppThread) =>
          ingestor.ingestNormalized({
            providerSessionId,
            providerInstanceId: modelSelection.instanceId,
            threadId: rootEvent.threadId,
            event: { type: "app_thread.created", driver: CODEX_DRIVER, appThread },
          });
        yield* eventSink.write({ events: [rootEvent] });
        const created = yield* Effect.all([ingest(offered), ingest(offered)], {
          concurrency: "unbounded",
        });
        assert.deepEqual(
          created.flat().map((stored) => stored.event.type),
          ["thread.created"],
        );
        const saved = {
          ...offered,
          archivedAt: now,
          deletedAt: now,
          activeProviderThreadId: rootEvent.payload.activeProviderThreadId,
          branch: "user/checkout",
        };
        yield* eventSink.write({
          events: [
            {
              ...rootEvent,
              id: yield* idAllocator.allocate.event({ threadId: childThreadId }),
              threadId: childThreadId,
              type: "thread.deleted",
              payload: saved,
            },
          ],
        });
        for (const metadata of [
          { title: "Review checkout", modelSelection },
          { title: "Review checkout", modelSelection: { ...modelSelection, model: "gpt-6.1-sol" } },
        ]) {
          const updated = yield* ingest({ ...offered, ...metadata });
          assert.deepEqual(updated, []);
          const thread = yield* projectionStore.getThread(childThreadId);
          assert.deepEqual(thread, saved);
        }
        assert.deepEqual(
          yield* ingest({
            ...offered,
            title: "Review checkout",
            modelSelection: { ...modelSelection, model: "gpt-6.1-sol" },
          }),
          [],
        );
      }),
  );
  it.effect(
    "recovers a missing Claude child once and preserves saved metadata on later recovery",
    () =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const eventSink = yield* EventSink.EventSinkV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const ingestor = fixtureIngestor(yield* ProviderEventIngestor.ProviderEventIngestorV2);
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const rootEvent = yield* threadCreatedEvent(now);
        if (rootEvent.type !== "thread.created") throw new Error("Expected thread fixture");
        const driver = ProviderDriverKind.make("claude");
        const providerInstanceId = ProviderInstanceId.make("claude");
        const childThreadId = idAllocator.derive.threadFromProviderThread({
          driver,
          nativeThreadId: "recovered-claude-child",
        });
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId,
          threadId: rootEvent.threadId,
        });
        const recovered: OrchestrationV2AppThread = {
          ...rootEvent.payload,
          id: childThreadId,
          title: "Recovered subagent",
          providerInstanceId,
          modelSelection: { instanceId: providerInstanceId, model: "claude-sonnet-4-6" },
          activeProviderThreadId: null,
          createdBy: "agent",
          creationSource: "provider",
          lineage: {
            parentThreadId: rootEvent.threadId,
            relationshipToParent: "subagent",
            rootThreadId: rootEvent.threadId,
          },
        };
        const ingest = (appThread: OrchestrationV2AppThread, createOnly: boolean) =>
          ingestor.ingestNormalized({
            providerSessionId,
            providerInstanceId,
            threadId: rootEvent.threadId,
            event: { type: "app_thread.created", driver, appThread, createOnly },
          });
        yield* eventSink.write({ events: [rootEvent] });
        const created = yield* Effect.all([ingest(recovered, true), ingest(recovered, true)], {
          concurrency: "unbounded",
        });
        assert.deepEqual(
          created.flat().map((stored) => stored.event.type),
          ["thread.created"],
        );
        assert.deepEqual(yield* projectionStore.getThread(childThreadId), recovered);

        yield* ingest(
          {
            ...recovered,
            title: "Review authentication",
            modelSelection: { instanceId: providerInstanceId, model: "claude-opus-4-6" },
          },
          false,
        );
        const saved = yield* projectionStore.getThread(childThreadId);
        assert.equal(saved.title, "Review authentication");
        assert.equal(saved.modelSelection.model, "claude-opus-4-6");
        assert.deepEqual(yield* ingest(recovered, true), []);
        assert.deepEqual(yield* projectionStore.getThread(childThreadId), saved);
      }),
  );

  it.effect.each(["codex", "claudeAgent"] as const)(
    "moves a %s native subagent's thread to its later model through a database lock",
    (driverKind) =>
      Effect.gen(function* () {
        const providerDriver = ProviderDriverKind.make(driverKind);
        const modelSelection = {
          instanceId: ProviderInstanceId.make(driverKind),
          model: "parent-model",
        };
        const now = yield* DateTime.now;
        const eventSink = yield* EventSink.EventSinkV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
        const ingestor = fixtureIngestor(yield* ProviderEventIngestor.ProviderEventIngestorV2);
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const rootEvent = yield* threadCreatedEvent(now);
        if (rootEvent.type !== "thread.created") {
          throw new Error("Expected a thread.created fixture event");
        }
        const childThreadId = idAllocator.derive.threadFromProviderThread({
          driver: providerDriver,
          nativeThreadId: "native-late-model-subagent",
        });
        const providerSessionId = yield* idAllocator.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId: rootEvent.threadId,
        });
        const ingest = (event: ProviderEventIngestor.ProviderEventIngestInput["event"]) =>
          ingestor.ingestNormalized({
            providerSessionId,
            providerInstanceId: modelSelection.instanceId,
            threadId: rootEvent.threadId,
            event,
          });
        yield* eventSink.write({ events: [rootEvent] });
        // The subagent's thread starts on the parent's model and options.
        yield* ingest({
          type: "app_thread.created",
          driver: providerDriver,
          appThread: {
            ...rootEvent.payload,
            providerInstanceId: modelSelection.instanceId,
            id: childThreadId,
            forkedFrom: { type: "node", nodeId: NodeId.make("node:late-model-subagent") },
            title: "review design",
            modelSelection: {
              ...modelSelection,
              options: [{ id: "reasoningEffort", value: "xhigh" }],
            },
            activeProviderThreadId: null,
            lineage: {
              parentThreadId: rootEvent.threadId,
              relationshipToParent: "subagent",
              rootThreadId: rootEvent.threadId,
            },
          },
        });
        const subagentUpdated = {
          type: "subagent.updated",
          driver: providerDriver,
          subagent: {
            id: NodeId.make("node:late-model-subagent"),
            threadId: rootEvent.threadId,
            runId: null,
            parentNodeId: NodeId.make("node:root"),
            origin: "provider_native",
            createdBy: "agent",
            driver: providerDriver,
            providerInstanceId: modelSelection.instanceId,
            providerThreadId: null,
            childThreadId,
            nativeTaskRef: null,
            prompt: "Review the design",
            title: "review design",
            model: "gpt-6.1-sol",
            status: "running",
            result: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          },
        } satisfies ProviderEventIngestor.ProviderEventIngestInput["event"];

        const first = yield* ingest(subagentUpdated);
        const repeated = yield* ingest(subagentUpdated);
        const childThread = yield* projectionStore.getThread(childThreadId);

        assert.deepEqual(
          first.map((stored) => [stored.event.type, stored.event.threadId]),
          [
            ["subagent.updated", rootEvent.threadId],
            ["thread.model-selection-updated", childThreadId],
          ],
        );
        assert.deepEqual(
          repeated.map((stored) => stored.event.type),
          ["subagent.updated"],
        );
        assert.deepEqual(childThread.modelSelection, {
          instanceId: modelSelection.instanceId,
          model: "gpt-6.1-sol",
        });

        // A selection the provider reports, effort included, replaces the thread's.
        const reportedSelection = {
          instanceId: modelSelection.instanceId,
          model: "gpt-6.1-sol",
          options: [{ id: "reasoningEffort", value: "low" }],
        };
        const reported = yield* ingest({
          ...subagentUpdated,
          subagent: { ...subagentUpdated.subagent, modelSelection: reportedSelection },
        });
        assert.deepEqual(
          reported.map((stored) => stored.event.type),
          ["subagent.updated", "thread.model-selection-updated"],
        );
        assert.deepEqual(
          (yield* projectionStore.getThread(childThreadId)).modelSelection,
          reportedSelection,
        );

        // A subagent recovered after a restart reports its model but no
        // selection; the same model keeps the effort the thread holds.
        const recovered = yield* ingest(subagentUpdated);
        assert.deepEqual(
          recovered.map((stored) => stored.event.type),
          ["subagent.updated"],
        );
        assert.deepEqual(
          (yield* projectionStore.getThread(childThreadId)).modelSelection,
          reportedSelection,
        );
      }).pipe(
        // Fresh: the shared test layer has already built the ingestor this replaces.
        Effect.provide(
          Layer.fresh(
            layerFailingWrites([lockTimeout, lockTimeout], (events) =>
              events.some((event) => event.type === "thread.model-selection-updated"),
            ),
          ),
        ),
      ),
  );

  it.effect.each([
    "user-selection",
    "user-provider-selection",
    "reported-selection-instance",
    "independent-run",
    "parent",
    "relationship",
    "fork-node",
    "instance",
    "selection-instance",
    "user-during-lock",
  ] as const)("does not overwrite a native child's model after %s takes ownership", (scenario) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const sink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = fixtureIngestor(yield* ProviderEventIngestor.ProviderEventIngestorV2);
      const ids = yield* IdAllocator.IdAllocatorV2;
      const root = yield* threadCreatedEvent(now);
      if (root.type !== "thread.created") return yield* Effect.die("expected thread fixture");
      const nodeId = NodeId.make(`node:owned-model:${scenario}`);
      const childId = ids.derive.threadFromProviderThread({
        driver: CODEX_DRIVER,
        nativeThreadId: `owned-model:${scenario}`,
      });
      const child: OrchestrationV2AppThread = {
        ...root.payload,
        id: childId,
        providerInstanceId:
          scenario === "instance" ? ProviderInstanceId.make("other") : modelSelection.instanceId,
        modelSelection: {
          ...modelSelection,
          instanceId:
            scenario === "selection-instance"
              ? ProviderInstanceId.make("other")
              : modelSelection.instanceId,
          options: [{ id: "reasoningEffort", value: "low" }],
        },
        lineage: {
          rootThreadId: root.threadId,
          parentThreadId: scenario === "parent" ? childId : root.threadId,
          relationshipToParent: scenario === "relationship" ? "fork" : "subagent",
        },
        forkedFrom: {
          type: "node",
          nodeId: scenario === "fork-node" ? NodeId.make("other-node") : nodeId,
        },
      };
      yield* sink.write({
        events: [
          root,
          {
            ...root,
            id: yield* ids.allocate.event({ threadId: childId }),
            threadId: childId,
            payload: child,
          },
        ],
      });
      const select = Effect.gen(function* () {
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId: childId }),
              type:
                scenario === "user-provider-selection"
                  ? "thread.provider-switched"
                  : "thread.model-selection-updated",
              threadId: childId,
              occurredAt: now,
              payload: {
                ...child,
                modelSelection: { ...child.modelSelection, model: "user-model" },
              },
            },
          ],
        });
      });
      if (scenario === "user-selection" || scenario === "user-provider-selection") yield* select;
      if (scenario === "independent-run")
        yield* sink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId: childId }),
              type: "run.created",
              threadId: childId,
              occurredAt: now,
              payload: {
                id: RunId.make("independent-run"),
                threadId: childId,
                ordinal: 1,
                providerInstanceId: modelSelection.instanceId,
                modelSelection,
                providerThreadId: null,
                userMessageId: MessageId.make("independent-message"),
                rootNodeId: NodeId.make("independent-node"),
                activeAttemptId: null,
                status: "completed",
                requestedAt: now,
                startedAt: now,
                completedAt: now,
                checkpointId: null,
                contextHandoffId: null,
              },
            },
          ],
        });
      let target = ingestor;
      if (scenario === "user-during-lock") {
        const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
        target = fixtureIngestor(
          yield* ProviderEventIngestor.ProviderEventIngestorV2.pipe(
            Effect.provide(Layer.fresh(ProviderEventIngestor.layer)),
            Effect.provideService(ThreadCommandExecutor.ThreadCommandExecutor, {
              ...executor,
              withLock: (threadId, effect) =>
                executor.withLock(threadId, select.pipe(Effect.andThen(effect))),
            }),
          ),
        );
      }
      const before = (yield* projections.getThread(childId)).modelSelection;
      const stored = yield* target.ingestNormalized({
        providerSessionId: yield* ids.allocate.providerSession({
          providerInstanceId: modelSelection.instanceId,
          threadId: root.threadId,
        }),
        providerInstanceId: modelSelection.instanceId,
        threadId: root.threadId,
        event: {
          type: "subagent.updated",
          driver: CODEX_DRIVER,
          subagent: {
            id: nodeId,
            threadId: root.threadId,
            runId: null,
            parentNodeId: NodeId.make("root-node"),
            origin: "provider_native",
            createdBy: "agent",
            driver: CODEX_DRIVER,
            providerInstanceId: modelSelection.instanceId,
            providerThreadId: null,
            childThreadId: childId,
            nativeTaskRef: null,
            prompt: "review",
            title: "review",
            model: "late-native-model",
            ...(scenario === "reported-selection-instance"
              ? {
                  modelSelection: {
                    instanceId: ProviderInstanceId.make("wrong-reported-instance"),
                    model: "late-native-model",
                  },
                }
              : {}),
            status: "completed",
            result: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
          },
        },
      });
      assert.deepEqual(
        stored.map((entry) => entry.event.type),
        ["subagent.updated"],
      );
      assert.deepEqual(
        (yield* projections.getThread(childId)).modelSelection,
        scenario === "user-during-lock" ? { ...before, model: "user-model" } : before,
      );
    }),
  );
});
