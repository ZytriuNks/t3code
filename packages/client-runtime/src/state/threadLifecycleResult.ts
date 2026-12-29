import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DispatchCommandResult } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import { msg, type M } from "gt-i18n";
import threadLifecycleMessages from "./threadLifecycleResult.messages.json" with { type: "json" };

export const THREAD_LIFECYCLE_MESSAGES = threadLifecycleMessages satisfies {
  readonly en: Readonly<Record<keyof typeof threadLifecycleMessages.en, string>>;
  readonly "zh-CN": Readonly<Record<keyof typeof threadLifecycleMessages.en, string>>;
};

type ThreadLifecycleNoticeMessageKey =
  | "thread.lifecycle.saved"
  | "thread.lifecycle.archived"
  | "thread.lifecycle.unarchived"
  | "thread.lifecycle.deleted"
  | "thread.lifecycle.cleanupPending"
  | "thread.lifecycle.cleanupFailed";

export function resolveThreadLifecycleNoticeMessage(
  resolve: M,
  key: ThreadLifecycleNoticeMessageKey,
  count = 0,
): string {
  switch (key) {
    case "thread.lifecycle.saved":
      return resolve(msg("Thread state saved"));
    case "thread.lifecycle.archived":
      return resolve(msg("Thread and its subagents archived"));
    case "thread.lifecycle.unarchived":
      return resolve(msg("Thread and its subagents unarchived"));
    case "thread.lifecycle.deleted":
      return resolve(msg("Thread and its subagents deleted from T3"));
    case "thread.lifecycle.cleanupPending":
      return resolve(msg`The thread state is saved. Resource cleanup is pending (${{ count }}).`);
    case "thread.lifecycle.cleanupFailed":
      return resolve(
        msg`The thread state is saved. Resource cleanup needs attention (${{ count }} failed).`,
      );
  }
}

export function threadDeleteWarning(
  resolve: M,
  targets: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
  configs: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "environment">>,
): string {
  const cascade = targets.every(
    ({ environmentId }) =>
      configs.get(environmentId)?.environment.capabilities.threadLifecycleCascade === true,
  );
  if (targets.length === 1) {
    return cascade
      ? resolve(
          msg(
            "Delete this thread from T3? Subagents are included if the server confirms cascading deletion. This cannot be undone.",
          ),
        )
      : resolve(msg("Delete this thread from T3? This cannot be undone."));
  }
  return cascade
    ? resolve(
        msg(
          "Delete these threads from T3? Subagents are included if the server confirms cascading deletion. This cannot be undone.",
        ),
      )
    : resolve(msg("Delete these threads from T3? This cannot be undone."));
}

export function resolveThreadLifecycleNotice(
  operation: "archive" | "unarchive" | "delete",
  result: OrchestrationV2DispatchCommandResult,
  supportsCascade: boolean | undefined,
) {
  const lifecycle = result.lifecycle;
  if (lifecycle === undefined) return null;
  const { pendingCount, failedCount } = lifecycle.cleanup;
  const title =
    supportsCascade === true
      ? (
          {
            archive: "thread.lifecycle.archived",
            unarchive: "thread.lifecycle.unarchived",
            delete: "thread.lifecycle.deleted",
          } as const
        )[operation]
      : ("thread.lifecycle.saved" as const);
  if (failedCount > 0)
    return { title, warning: "thread.lifecycle.cleanupFailed" as const, count: failedCount };
  if (operation === "delete") return null;
  if (pendingCount > 0)
    return { title, warning: "thread.lifecycle.cleanupPending" as const, count: pendingCount };
  return supportsCascade === true ? { title, warning: null, count: 0 } : null;
}
