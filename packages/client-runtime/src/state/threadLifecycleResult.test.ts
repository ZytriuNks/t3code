import { describe, expect, it } from "vite-plus/test";
import { mSource } from "gt-i18n";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";

import {
  resolveThreadBatchNotice,
  resolveThreadLifecycleNotice,
  resolveThreadLifecycleNoticeMessage,
} from "./threadLifecycleResult.ts";

describe("lifecycle feedback", () => {
  const result = {
    sequence: 9,
    lifecycle: {
      commandId: CommandId.make("command"),
      rootThreadId: ThreadId.make("root"),
      affectedThreadIds: [ThreadId.make("root"), ThreadId.make("child")],
      cleanup: { pendingCount: 0, failedCount: 0 },
    },
  };
  it("resolves lifecycle copy through the active GT resolver", () => {
    expect(resolveThreadLifecycleNoticeMessage(mSource, "thread.lifecycle.saved")).toBe(
      "Thread state saved",
    );
    expect(resolveThreadLifecycleNoticeMessage(mSource, "thread.lifecycle.cleanupFailed", 3)).toBe(
      "The thread state is saved. Resource cleanup needs attention (3 failed).",
    );
    expect(
      resolveThreadBatchNotice(
        mSource,
        "delete",
        [result, { sequence: 11 }],
        ["Denied", "Offline"],
      ),
    ).toEqual({
      title: "Could not delete 2 threads",
      message: "Denied",
    });
  });
  it("does not claim a cascade without both the capability and a real result", () => {
    expect(resolveThreadLifecycleNotice("archive", { sequence: 9 }, true)).toBeNull();
    expect(resolveThreadLifecycleNotice("archive", result, undefined)).toBeNull();
    expect(resolveThreadLifecycleNotice("archive", result, true)?.title).toBe(
      "thread.lifecycle.archived",
    );
  });
  it("keeps a successful deletion and pending resource cleanup silent", () => {
    expect(resolveThreadLifecycleNotice("delete", result, true)).toBeNull();
    const pending = {
      ...result,
      lifecycle: { ...result.lifecycle, cleanup: { pendingCount: 3, failedCount: 0 } },
    };
    expect(resolveThreadLifecycleNotice("delete", pending, true)).toBeNull();
    expect(resolveThreadBatchNotice(mSource, "delete", [{ sequence: 3 }, pending], [])).toBeNull();
    expect(
      resolveThreadBatchNotice(mSource, "archive", [{ sequence: 3 }, pending], [])?.message,
    ).toBe("The thread state is saved. Resource cleanup is pending (3).");
  });

  it("reports failed deletion cleanup even if other resources are pending", () => {
    expect(
      resolveThreadLifecycleNotice(
        "delete",
        {
          ...result,
          lifecycle: { ...result.lifecycle, cleanup: { pendingCount: 3, failedCount: 2 } },
        },
        undefined,
      ),
    ).toEqual({
      title: "thread.lifecycle.saved",
      warning: "thread.lifecycle.cleanupFailed",
      count: 2,
    });
  });
});
