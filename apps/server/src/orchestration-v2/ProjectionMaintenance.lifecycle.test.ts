import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as EventSink from "./EventSink.ts";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectionMaintenance from "./ProjectionMaintenance.ts";
import { buildBoundedThreadProjection } from "./threadHistoryPaging.ts";
import { applyOrchestrationV2ProjectionEvent } from "../../../../packages/client-runtime/src/state/orchestrationV2Projection.ts";
import { makePersistenceLayers } from "../../testkit/PersistenceLayers.ts";
import {
  makeThread,
  threadCreatedEvent,
  TEST_PROVIDER_INSTANCE_ID as providerInstanceId,
  TEST_MODEL_SELECTION as modelSelection,
} from "../../testkit/PersistenceFixtures.ts";
const { layerAll: layerTest } = makePersistenceLayers();
it.layer(layerTest)("replay after lifecycle maintenance", (it) => {
  it.effect("old cursor replay keeps thread.deleted after non-anchor history is reclaimed", () =>
    Effect.gen(function* () {
      const sink = yield* EventSink.EventSinkV2;
      const events = yield* EventStore.EventStoreV2;
      const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
      const sql = yield* SqlClient.SqlClient;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread:reclaimed-old-cursor");
      const thread = makeThread(threadId, now);
      const commandId = CommandId.make("command:reclaimed-old-cursor:delete");
      const deletedAt = now;
      const written = yield* sink.write({
        commandId,
        events: [
          threadCreatedEvent("event:reclaimed-old-cursor:create", thread, now),
          {
            id: EventId.make("event:reclaimed-old-cursor:middle"),
            type: "thread.metadata-updated",
            threadId,
            occurredAt: now,
            payload: { ...thread, title: "Intermediate title" },
          },
          {
            id: EventId.make("event:reclaimed-old-cursor:delete"),
            type: "thread.deleted",
            threadId,
            occurredAt: deletedAt,
            payload: { ...thread, deletedAt },
            deletionRecord: {
              threadId,
              projectId: thread.projectId,
              parentThreadId: null,
              operationRootThreadId: threadId,
              deletedAt: DateTime.formatIso(deletedAt),
              commandId,
              scope: "t3_only",
              sessions: [],
            },
          },
        ],
      });
      const cursor = written[0]!.sequence;
      const deletionSequence = written[2]!.sequence;
      yield* sql`
        INSERT INTO orchestration_command_receipts (
          command_id, aggregate_kind, aggregate_id, accepted_at, result_sequence,
          status, error, command_type
        ) VALUES (
          ${commandId}, 'thread', ${threadId}, ${DateTime.formatIso(now)},
          ${deletionSequence}, 'accepted', NULL, 'thread.delete'
        )
      `;

      const summary = yield* maintenance.reclaimDeletedThreadData;
      const replayed = yield* events
        .read({ threadId, afterSequence: cursor })
        .pipe(Stream.runCollect);

      assert.equal(summary.reclaimedThreadCount, 1);
      assert.deepEqual(
        replayed.map((row) => [row.sequence, row.event.type]),
        [[deletionSequence, "thread.deleted"]],
      );
    }),
  );

  it.effect(
    "retains partial replay for recent tools and keeps their result in the projection after pruning",
    () =>
      Effect.gen(function* () {
        const sink = yield* EventSink.EventSinkV2;
        const store = yield* EventStore.EventStoreV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("thread:compact-partial-replay");
        const thread = makeThread(threadId, now);
        const run: OrchestrationV2Run = {
          id: RunId.make("run:compact-partial-replay:old"),
          threadId,
          ordinal: 1,
          providerInstanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make("message:compact-partial-replay"),
          rootNodeId: null,
          activeAttemptId: null,
          status: "running",
          queuePosition: null,
          requestedAt: now,
          startedAt: now,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        };
        const newerRun: OrchestrationV2Run = {
          ...run,
          id: RunId.make("run:compact-partial-replay:new"),
          ordinal: 2,
          status: "completed",
          completedAt: now,
        };
        const itemId = TurnItemId.make("item:compact-partial-replay:old");
        const item = (
          suffix: string,
          text: string,
        ): Extract<OrchestrationV2DomainEvent, { type: "turn-item.updated" }> => ({
          id: EventId.make(`event:compact-partial-replay:${suffix}`),
          type: "turn-item.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: itemId,
            threadId,
            runId: run.id,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            type: "dynamic_tool",
            toolName: "background-command",
            input: {},
            output: text,
            status: suffix === "final" ? "completed" : "running",
            title: null,
            startedAt: now,
            completedAt: suffix === "final" ? now : null,
            updatedAt: now,
          },
        });
        const runEvent = (
          suffix: string,
          payload: OrchestrationV2Run,
        ): OrchestrationV2DomainEvent => ({
          id: EventId.make(`event:compact-partial-replay:${suffix}`),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload,
        });
        const newerItem = item("newer-item", "newer");
        yield* sink.write({
          events: [
            threadCreatedEvent("event:compact-partial-replay:create", thread, now),
            runEvent("old-run", run),
            runEvent("new-run", newerRun),
            item("first", "first"),
            {
              ...newerItem,
              payload: {
                ...newerItem.payload,
                id: TurnItemId.make("item:compact-partial-replay:new"),
                runId: newerRun.id,
              },
            },
          ],
        });
        const cursor = yield* store.latestSequence();
        const bounded = buildBoundedThreadProjection({
          projection: yield* projections.getThreadProjection(threadId),
          snapshotSequence: cursor,
          policy: { maxItems: 1, maxUserTurns: 1, maxEncodedBytes: 256 * 1024 },
        });
        assert.isFalse(bounded.projection.turnItems.some((row) => row.id === itemId));
        assert.equal(bounded.projection.runs.find((row) => row.id === run.id)?.status, "running");
        yield* sink.write({
          events: [
            ...Array.from({ length: 60 }, (_, index) =>
              item(`progress-${index}`, `progress ${index}`),
            ),
            runEvent("completed-run", { ...run, status: "completed", completedAt: now }),
            item("final", "final output"),
          ],
        });
        const replay = (events: ReadonlyArray<OrchestrationV2DomainEvent>) => {
          let projection: OrchestrationV2ThreadProjection | null = bounded.projection;
          let watermark = bounded.latestLocalTurnOrdinal;
          for (const event of events) {
            projection = applyOrchestrationV2ProjectionEvent(projection, event, {
              partialTimeline: true,
              latestLocalTurnOrdinal: watermark,
            });
            if (event.type === "turn-item.updated") {
              watermark = Math.max(watermark ?? 0, event.payload.ordinal);
            }
          }
          return projection;
        };
        const readTail = store.read({ threadId, afterSequence: cursor }).pipe(Stream.runCollect);
        const beforeTail = yield* readTail;
        const before = replay(beforeTail.map((row) => row.event));
        const originalItem = before?.turnItems.find((row) => row.id === itemId);
        assert.equal(
          originalItem?.type === "dynamic_tool" ? originalItem.output : undefined,
          "final output",
        );

        yield* maintenance.pruneEventStore();
        const retainedTail = yield* readTail;
        assert.deepEqual(retainedTail, beforeTail);
        const after = replay(retainedTail.map((row) => row.event));
        const recoveredItem = after?.turnItems.find((row) => row.id === itemId);
        assert.equal(
          recoveredItem?.type === "dynamic_tool" ? recoveredItem.output : undefined,
          "final output",
        );
        assert.deepEqual(after, before);
        yield* TestClock.adjust("1 day");
        assert.isAbove((yield* maintenance.pruneEventStore()).deletedEventCount, 0);
        const projected = (yield* projections.getThreadProjection(threadId)).turnItems.find(
          (row) => row.id === itemId,
        );
        assert.equal(
          projected?.type === "dynamic_tool" ? projected.output : undefined,
          "final output",
        );
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );
});
