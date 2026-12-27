import type { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ThreadLifecycleResourceBlockedError } from "@t3tools/contracts/threadLifecycleResources";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as EffectOutbox from "./EffectOutbox.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadOwnership from "./ThreadOwnership.ts";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export class ThreadLifecycleResourceError extends Schema.TaggedError<ThreadLifecycleResourceError>()(
  "ThreadLifecycleResourceError",
  {
    operation: Schema.Literals(["attachments", "cleanup-status"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Thread lifecycle resource ${this.operation} failed.`;
  }
}

export class ThreadLifecycleResources extends Context.Service<
  ThreadLifecycleResources,
  {
    readonly assertCanCreate: (
      threadId: ThreadId,
    ) => Effect.Effect<void, ThreadLifecycleResourceBlockedError>;
    /** Only the short publication/commit belongs here; prepare long I/O before acquiring the root. */
    readonly withCreateCommit: <A, E, R>(
      threadId: ThreadId,
      commit: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | ThreadLifecycleResourceBlockedError, R>;
    readonly safeAttachmentIds: (
      threadIds: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<ReadonlyArray<string>, ThreadLifecycleResourceError>;
    readonly getCleanupStatus: (
      commandId: CommandId,
    ) => Effect.Effect<
      { readonly pendingCount: number; readonly failedCount: number },
      ThreadLifecycleResourceError
    >;
    readonly awaitCleanup: (
      commandId: CommandId,
    ) => Effect.Effect<
      { readonly pendingCount: number; readonly failedCount: number },
      ThreadLifecycleResourceError
    >;
  }
>()("t3/orchestration-v2/ThreadLifecycleResources") {}

const make = Effect.gen(function* () {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const ownership = yield* ThreadOwnership.ThreadOwnership;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const sql = yield* SqlClient.SqlClient;

  const assertCanCreate = Effect.fn("ThreadLifecycleResources.assertCanCreate")(
    function* (threadId: ThreadId) {
      yield* ownership
        .resolveRoot(threadId)
        .pipe(
          Effect.mapError(
            (cause) =>
              new ThreadLifecycleResourceBlockedError({ threadId, reason: "ownership", cause }),
          ),
        );
      const path = yield* store
        .getOwnershipPath(threadId)
        .pipe(
          Effect.mapError(
            (cause) =>
              new ThreadLifecycleResourceBlockedError({ threadId, reason: "ownership", cause }),
          ),
        );
      const ids = path.map((member) => member.id);
      const deleted =
        yield* sql`SELECT thread_id FROM orchestration_v2_thread_deletions WHERE ${sql.in("thread_id", ids)}`;
      if (
        deleted.length > 0 ||
        path.some((member) => member.archivedAt !== null || member.deletedAt !== null)
      )
        return yield* new ThreadLifecycleResourceBlockedError({ threadId, reason: "inactive" });
      const cleanup = yield* outbox.listLifecycleCleanup(ids);
      if (cleanup[0] !== undefined)
        return yield* new ThreadLifecycleResourceBlockedError({
          threadId,
          reason: "cleanup",
          effectId: cleanup[0].id,
        });
    },
    (effect, threadId) =>
      Effect.mapError(effect, (cause) =>
        cause._tag === "ThreadLifecycleResourceBlockedError"
          ? cause
          : new ThreadLifecycleResourceBlockedError({ threadId, reason: "unavailable", cause }),
      ),
  );

  const withCreateCommit = Effect.fn("ThreadLifecycleResources.withCreateCommit")(function* <
    A,
    E,
    R,
  >(threadId: ThreadId, commit: Effect.Effect<A, E, R>) {
    const root = yield* ownership
      .resolveRoot(threadId)
      .pipe(
        Effect.mapError(
          (cause) =>
            new ThreadLifecycleResourceBlockedError({ threadId, reason: "ownership", cause }),
        ),
      );
    return yield* ownership.withRoots(
      [root],
      assertCanCreate(threadId).pipe(Effect.andThen(commit)),
    );
  });

  const safeAttachmentIds = Effect.fn("ThreadLifecycleResources.safeAttachmentIds")(
    function* (threadIds: ReadonlyArray<ThreadId>) {
      if (threadIds.length === 0) return [];
      const attachmentIds = yield* Effect.forEach(threadIds, (threadId) =>
        store.getThreadAttachmentIds(threadId),
      );
      const candidates = [...new Set(attachmentIds.flat())];
      if (candidates.length === 0) return [];
      // ProjectionStore already excludes the run ranges shown by live forks. Only trust
      // that boundary if every hop back to the source is a confirmed run fork.
      const dependencies = yield* sql<{
        readonly source_id: string | null;
        readonly known: number;
        readonly bounded: number;
      }>`
        WITH RECURSIVE edges(source_id, target_id, is_fork) AS (
          SELECT json_extract(payload_json, '$.forkedFrom.threadId'), thread_id, 1
          FROM orchestration_v2_projection_threads WHERE json_type(payload_json, '$.forkedFrom') = 'object'
          UNION
          SELECT json_extract(payload_json, '$.lineage.parentThreadId'), thread_id, 1
          FROM orchestration_v2_projection_threads WHERE json_extract(payload_json, '$.lineage.relationshipToParent') = 'fork'
          UNION
          SELECT source_thread_id, target_thread_id, type = 'fork' FROM orchestration_v2_projection_context_transfers
        ), run_forks(source_id, target_id) AS (
          SELECT transfer.source_thread_id, fork.thread_id
          FROM orchestration_v2_projection_context_transfers transfer
          JOIN orchestration_v2_projection_threads fork ON fork.thread_id = transfer.target_thread_id
          JOIN orchestration_v2_projection_runs run ON run.thread_id = transfer.source_thread_id
            AND run.run_id = json_extract(fork.payload_json, '$.forkedFrom.runId')
          WHERE transfer.type = 'fork' AND json_extract(fork.payload_json, '$.forkedFrom.type') = 'run'
            AND json_extract(fork.payload_json, '$.forkedFrom.threadId') = transfer.source_thread_id
            AND json_extract(fork.payload_json, '$.lineage.sideChat') IS NOT 1
        ), readers(thread_id, inherited, bounded) AS (
          SELECT thread_id, 0, 1 FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL AND NOT ${sql.in("thread_id", threadIds)}
          UNION
          SELECT target_thread_id, 0, 0 FROM orchestration_v2_projection_context_transfers transfer
          WHERE status = 'pending' AND NOT ${sql.in("target_thread_id", threadIds)}
            AND (transfer.type <> 'fork' OR NOT EXISTS (
              SELECT 1 FROM orchestration_v2_projection_threads t WHERE t.thread_id = transfer.target_thread_id
            ))
          UNION
          SELECT edges.source_id, 1, readers.bounded AND edges.is_fork AND run_forks.target_id IS NOT NULL
          FROM readers JOIN edges ON edges.target_id = readers.thread_id
          LEFT JOIN run_forks ON run_forks.source_id = edges.source_id AND run_forks.target_id = edges.target_id
        )
        SELECT readers.thread_id AS source_id, source.thread_id IS NOT NULL AS known, readers.bounded
        FROM readers LEFT JOIN orchestration_v2_projection_threads source ON source.thread_id = readers.thread_id
        WHERE inherited = 1
      `;
      // Unknown provenance is not proof that the candidate has no surviving reader.
      if (dependencies.some((edge) => edge.source_id === null || edge.known === 0)) return [];
      const protectedIds = [...new Set(dependencies.map((edge) => edge.source_id!))];
      const unbounded = new Set(
        dependencies.filter((edge) => !edge.bounded).map((edge) => edge.source_id),
      );
      const retained = new Set<string>();
      for (const [index, id] of threadIds.entries()) {
        if (unbounded.has(id))
          for (const candidate of attachmentIds[index]!) retained.add(candidate);
      }
      // A deleted intermediate source still exposes both messages and tool output to its surviving readers.
      const encodedCandidates = encodeIds(candidates);
      const referenced = yield* sql<{ readonly id: string }>`
        SELECT DISTINCT json_extract(attachment.value, '$.id') AS id
        FROM orchestration_v2_projection_messages message
        JOIN orchestration_v2_projection_threads thread ON thread.thread_id = message.thread_id,
          json_each(message.payload_json, '$.attachments') attachment
        WHERE (thread.deleted_at IS NULL OR ${sql.in("thread.thread_id", protectedIds)})
          AND NOT ${sql.in("thread.thread_id", threadIds)}
          AND EXISTS (SELECT 1 FROM json_each(${encodedCandidates}) candidate
            WHERE candidate.value = json_extract(attachment.value, '$.id'))
        UNION
        SELECT candidate.value AS id FROM orchestration_v2_projection_turn_items item
        JOIN orchestration_v2_projection_threads thread ON thread.thread_id = item.thread_id,
          json_each(${encodedCandidates}) candidate
        WHERE (thread.deleted_at IS NULL OR ${sql.in("thread.thread_id", protectedIds)})
          AND NOT ${sql.in("thread.thread_id", threadIds)}
          AND item.type = 'dynamic_tool' AND instr(item.payload_json, candidate.value) > 0
      `;
      for (const reference of referenced) retained.add(reference.id);
      return candidates.filter((id) => !retained.has(id));
    },
    Effect.mapError(
      (cause) => new ThreadLifecycleResourceError({ operation: "attachments", cause }),
    ),
  );

  const listCleanup = Effect.fn("ThreadLifecycleResources.listCleanup")(function* (
    commandId: CommandId,
  ) {
    const effects = yield* outbox.listByCommandId(commandId);
    // Older deletions used separate cascade command IDs. The parent command's committed
    // events identify the exact cascade and its members even when the command is replayed.
    // Without the hint the V2 thread-event index wins and every status poll scans the store.
    const cascades = yield* sql<{ readonly id: string; readonly status: string }>`
      WITH deleted(thread_id, operation_root_id, cleanup_command_id, project_id, lineage) AS (
        SELECT stream_id,
          json_extract(metadata_json, '$.deletionRecord.operationRootThreadId'),
          json_extract(metadata_json, '$.deletionRecord.commandId'),
          json_extract(payload_json, '$.projectId'),
          json_extract(payload_json, '$.lineage')
        FROM orchestration_events INDEXED BY idx_orch_events_command_id
        WHERE command_id = ${commandId} AND event_type = 'thread.deleted'
          AND aggregate_kind = 'thread' AND application_event_version = 2
          AND json_extract(metadata_json, '$.deletionRecord.threadId') = stream_id
      )
      SELECT DISTINCT cleanup.effect_id AS id, cleanup.status
      FROM deleted parent
      JOIN deleted side ON side.operation_root_id = parent.thread_id
        AND side.project_id = parent.project_id
        AND json_extract(side.lineage, '$.parentThreadId') = parent.thread_id
        AND json_extract(side.lineage, '$.relationshipToParent') = 'fork'
        AND json_extract(side.lineage, '$.sideChat') = 1
        AND side.cleanup_command_id = (${commandId} || ':cascade:' || side.thread_id)
      JOIN deleted member ON member.operation_root_id = side.operation_root_id
        AND member.cleanup_command_id = side.cleanup_command_id
        AND member.project_id = side.project_id
      JOIN orchestration_v2_effect_outbox cleanup ON cleanup.command_id = side.cleanup_command_id
        AND cleanup.thread_id = member.thread_id
      WHERE parent.thread_id = parent.operation_root_id AND parent.cleanup_command_id = ${commandId}
        AND (
          (json_extract(cleanup.payload_json, '$.lifecycle.rootThreadId') = side.thread_id
            AND json_extract(cleanup.payload_json, '$.lifecycle.commandId') = side.cleanup_command_id)
          OR (cleanup.effect_type = 'thread-content.purge' AND cleanup.effect_id =
            ('effect:' || side.cleanup_command_id || ':' || member.thread_id || ':thread-content.purge'))
        )
    `;
    return [...effects, ...cascades];
  });

  const getCleanupStatus = Effect.fn("ThreadLifecycleResources.getCleanupStatus")(
    function* (commandId: CommandId) {
      const effects = yield* listCleanup(commandId);
      return {
        pendingCount: effects.filter(
          (effect) => effect.status === "pending" || effect.status === "running",
        ).length,
        failedCount: effects.filter(
          (effect) => effect.status === "failed" || effect.status === "cancelled",
        ).length,
      };
    },
    Effect.mapError(
      (cause) => new ThreadLifecycleResourceError({ operation: "cleanup-status", cause }),
    ),
  );
  const awaitCleanup = Effect.fn("ThreadLifecycleResources.awaitCleanup")(
    function* (commandId: CommandId) {
      const effects = yield* listCleanup(commandId);
      yield* Effect.forEach(effects, (effect) => outbox.awaitSettled(effect.id), { discard: true });
      return yield* getCleanupStatus(commandId);
    },
    Effect.mapError(
      (cause) => new ThreadLifecycleResourceError({ operation: "cleanup-status", cause }),
    ),
  );
  return ThreadLifecycleResources.of({
    assertCanCreate,
    withCreateCommit,
    safeAttachmentIds,
    getCleanupStatus,
    awaitCleanup,
  });
});

export const layer = Layer.effect(ThreadLifecycleResources, make).pipe(
  Layer.provide(ThreadOwnership.layer),
  Layer.provide(Layer.merge(ProjectionStore.layer, EffectOutbox.layer)),
);
