import { describe, expect, it } from "vite-plus/test";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { resolveThreadLifecycleNotice } from "./threadLifecycleResult.ts";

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
  it("does not claim a cascade without both the capability and a real result", () => {
    expect(resolveThreadLifecycleNotice("archive", { sequence: 9 }, true)).toBeNull();
    expect(resolveThreadLifecycleNotice("archive", result, undefined)).toBeNull();
    expect(resolveThreadLifecycleNotice("archive", result, true)?.title).toBe(
      "thread.lifecycle.archived",
    );
  });
  it("keeps a successful deletion and pending resource cleanup silent", () => {
    expect(resolveThreadLifecycleNotice("delete", result, true)).toBeNull();
    expect(
      resolveThreadLifecycleNotice(
        "delete",
        {
          ...result,
          lifecycle: { ...result.lifecycle, cleanup: { pendingCount: 3, failedCount: 0 } },
        },
        true,
      ),
    ).toBeNull();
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
