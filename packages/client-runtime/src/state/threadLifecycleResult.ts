import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DispatchCommandResult } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import { msg, part, plural, type M } from "gt-i18n";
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
  if (result.lifecycle === undefined) return null;
  return lifecycleNotice(operation, result.lifecycle.cleanup, supportsCascade);
}

function lifecycleNotice(
  operation: "archive" | "unarchive" | "delete",
  {
    pendingCount,
    failedCount,
  }: NonNullable<OrchestrationV2DispatchCommandResult["lifecycle"]>["cleanup"],
  supportsCascade: boolean | undefined,
) {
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

// 一次批量操作只显示一个对话框。命令已成功时，资源清理失败不计入命令失败数。
export function resolveThreadBatchNotice(
  resolve: M,
  operation: "archive" | "delete",
  saved: ReadonlyArray<OrchestrationV2DispatchCommandResult>,
  failures: ReadonlyArray<string>,
) {
  let failedCount = 0;
  let pendingCount = 0;
  for (const { lifecycle } of saved) {
    if (!lifecycle) continue;
    failedCount += lifecycle.cleanup.failedCount;
    pendingCount += lifecycle.cleanup.pendingCount;
  }
  const notice = lifecycleNotice(operation, { failedCount, pendingCount }, false);
  const warning =
    notice?.warning && resolveThreadLifecycleNoticeMessage(resolve, notice.warning, notice.count);
  const count = failures.length;
  if (count === 0) {
    return warning
      ? {
          title: resolveThreadLifecycleNoticeMessage(resolve, "thread.lifecycle.saved"),
          message: warning,
        }
      : null;
  }
  const title =
    operation === "archive"
      ? count === 1
        ? msg("Could not archive thread")
        : msg`${plural(
            { count },
            {
              one: part`Could not archive ${{ count }} thread`,
              other: part`Could not archive ${{ count }} threads`,
            },
          )}`
      : count === 1
        ? msg("Could not delete thread")
        : msg`${plural(
            { count },
            {
              one: part`Could not delete ${{ count }} thread`,
              other: part`Could not delete ${{ count }} threads`,
            },
          )}`;
  return {
    title: resolve(title),
    message: warning ? `${failures[0]}\n\n${warning}` : failures[0]!,
  };
}
