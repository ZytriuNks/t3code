import type { OrchestrationV2DispatchCommandResult } from "@t3tools/contracts/orchestrationV2";
import threadLifecycleMessages from "./threadLifecycleResult.messages.json" with { type: "json" };

export const THREAD_LIFECYCLE_MESSAGES = threadLifecycleMessages satisfies {
  readonly en: Readonly<Record<keyof typeof threadLifecycleMessages.en, string>>;
  readonly "zh-CN": Readonly<Record<keyof typeof threadLifecycleMessages.en, string>>;
};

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
