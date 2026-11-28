import { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { parseAttachmentFileExtension, resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as DeviceService from "../device/DeviceService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as ThreadLifecycleResources from "./ThreadLifecycleResources.ts";
import * as ThreadOwnership from "./ThreadOwnership.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export class ResourceCleanupError extends Schema.TaggedError<ResourceCleanupError>()(
  "ResourceCleanupError",
  {
    operation: Schema.Literals(["terminal", "preview", "device", "attachment", "scheduled-tasks"]),
    threadId: Schema.optional(Schema.String),
    attachmentId: Schema.optional(Schema.String),
    cause: Schema.Defect(),
  },
) {}

export class ResourceCleanupService extends Context.Reference<{
  readonly cleanupScheduledTasks: (threadId: ThreadId) => Effect.Effect<void, ResourceCleanupError>;
  readonly suspendScheduledTasks: (threadId: ThreadId) => Effect.Effect<void, ResourceCleanupError>;
  readonly cleanupTerminals: (threadId: string) => Effect.Effect<void, ResourceCleanupError>;
  readonly cleanupPreviews: (threadId: string) => Effect.Effect<void, ResourceCleanupError>;
  /** Releases the thread's device claims, as `device_close` does; the devices stay booted. */
  readonly cleanupDevices: (threadId: ThreadId) => Effect.Effect<void, ResourceCleanupError>;
  readonly cleanupAttachments: (
    attachmentIds: ReadonlyArray<string>,
    threadId: ThreadId,
  ) => Effect.Effect<void, ResourceCleanupError>;
}>("t3/orchestration-v2/ResourceCleanupService", {
  defaultValue: () => ({
    cleanupScheduledTasks: () => Effect.void,
    suspendScheduledTasks: () => Effect.void,
    cleanupTerminals: () => Effect.void,
    cleanupPreviews: () => Effect.void,
    cleanupDevices: () => Effect.void,
    cleanupAttachments: () => Effect.void,
  }),
}) {}

export const layer = Layer.effect(
  ResourceCleanupService,
  Effect.gen(function* () {
    const terminals = yield* TerminalManager.TerminalManager;
    const previews = yield* PreviewManager.PreviewManager;
    const devices = yield* DeviceService.DeviceService;
    const fileSystem = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
    const resources = yield* ThreadLifecycleResources.ThreadLifecycleResources;
    const ownership = yield* ThreadOwnership.ThreadOwnership;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    return {
      suspendScheduledTasks: Effect.fn("ResourceCleanupService.suspendScheduledTasks")(function (
        threadId: ThreadId,
      ) {
        return scheduledTasks
          .disableForThread(threadId)
          .pipe(
            Effect.mapError(
              (cause) =>
                new ResourceCleanupError({ operation: "scheduled-tasks", threadId, cause }),
            ),
          );
      }),
      cleanupScheduledTasks: Effect.fn("ResourceCleanupService.cleanupScheduledTasks")(function (
        threadId: ThreadId,
      ) {
        return scheduledTasks
          .deleteForThread(threadId)
          .pipe(
            Effect.mapError(
              (cause) =>
                new ResourceCleanupError({ operation: "scheduled-tasks", threadId, cause }),
            ),
          );
      }),
      cleanupTerminals: Effect.fn("ResourceCleanupService.cleanupTerminals")(function (
        threadId: string,
      ) {
        return terminals
          .close({ threadId, deleteHistory: true })
          .pipe(
            Effect.mapError(
              (cause) => new ResourceCleanupError({ operation: "terminal", threadId, cause }),
            ),
          );
      }),
      cleanupPreviews: Effect.fn("ResourceCleanupService.cleanupPreviews")(function (
        threadId: string,
      ) {
        return previews
          .close({ threadId: ThreadId.make(threadId) })
          .pipe(
            Effect.mapError(
              (cause) => new ResourceCleanupError({ operation: "preview", threadId, cause }),
            ),
          );
      }),
      cleanupDevices: Effect.fn("ResourceCleanupService.cleanupDevices")(function* (
        threadId: ThreadId,
      ) {
        // One close per session, so a reconnecting host does not keep the other hosts' claims.
        const sessions = yield* devices.sessionsForThread(threadId);
        const [, failures] = yield* Effect.partition(
          sessions,
          (session) =>
            devices.close({ threadId, hostId: session.hostId, deviceId: session.deviceId }),
          { concurrency: 1 },
        );
        const [failure] = failures;
        if (failure !== undefined)
          return yield* new ResourceCleanupError({ operation: "device", threadId, cause: failure });
      }),
      cleanupAttachments: Effect.fn("ResourceCleanupService.cleanupAttachments")(
        function* (attachmentIds: ReadonlyArray<string>, threadId: ThreadId) {
          const root = yield* ownership.resolveRoot(threadId);
          const { history, safe } = yield* ownership.withRoots(
            [root],
            Effect.all({
              history: projections
                .getThreadAttachmentIds(threadId, { includeShownByLiveFork: true })
                .pipe(Effect.map((ids) => new Set(ids))),
              safe: resources.safeAttachmentIds([threadId]).pipe(Effect.map((ids) => new Set(ids))),
            }),
          );
          // Deletion already committed under this root: new forks cannot acquire a source dependency.
          // History files may be shared with forks; others (dismissed guest uploads) are this thread's own.
          // Keep filesystem I/O outside the short ownership publication boundary.
          yield* Effect.forEach(
            attachmentIds.filter((id) => !history.has(id) || safe.has(id)),
            (attachmentId) => {
              const extension = parseAttachmentFileExtension(attachmentId);
              const path =
                resolveAttachmentPathById({
                  attachmentsDir: config.attachmentsDir,
                  attachmentId,
                }) ??
                (extension
                  ? resolveAttachmentRelativePath({
                      attachmentsDir: config.attachmentsDir,
                      relativePath: `${attachmentId}.${extension}`,
                    })
                  : null);
              return path === null
                ? Effect.void
                : fileSystem.remove(path, { force: true }).pipe(
                    Effect.andThen(fileSystem.remove(`${path}.txt`, { force: true })),
                    Effect.mapError(
                      (cause) =>
                        new ResourceCleanupError({
                          operation: "attachment",
                          attachmentId,
                          cause,
                        }),
                    ),
                  );
            },
            { discard: true, concurrency: 4 },
          );
        },
        (effect, _attachmentIds, threadId) =>
          Effect.mapError(effect, (cause) =>
            cause._tag === "ResourceCleanupError"
              ? cause
              : new ResourceCleanupError({ operation: "attachment", threadId, cause }),
          ),
      ),
    };
  }),
).pipe(
  Layer.provide(ThreadLifecycleResources.layer),
  Layer.provide(ThreadOwnership.layer),
  Layer.provide(ProjectionStore.layer),
);
