import { assert, expect, it } from "@effect/vitest";
import { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

import { normalizeAnswerKeys, queueEntry } from "./handlers.ts";

it("queueEntry cuts queued text at a whole grapheme", () => {
  const runId = RunId.make("run-1");
  const entry = (text: string) =>
    queueEntry(
      {
        runs: [{ id: runId, status: "queued", userMessageId: MessageId.make("message-1") }],
        messages: [{ id: MessageId.make("message-1"), text }],
      } as unknown as Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
      runId,
      1000,
    );

  expect(entry(`${"a".repeat(999)}🇺🇸`)).toMatchObject({ text: "a".repeat(999), truncated: true });
  expect(entry(`${"a".repeat(999)}ကါ`)).toMatchObject({ text: "a".repeat(999), truncated: true });
  expect(entry("a".repeat(1000))).toMatchObject({ text: "a".repeat(1000), truncated: false });
});

it("normalizeAnswerKeys unwraps a quoted key only when it uniquely matches a question id", () => {
  expect(normalizeAnswerKeys({ '"0"': "Allow" }, new Set(["0"]))).toEqual({ "0": "Allow" });

  const withQuotes = 'Should I update "fs_backend.py"?';
  expect(
    normalizeAnswerKeys({ [JSON.stringify(withQuotes)]: "Yes" }, new Set([withQuotes])),
  ).toEqual({ [withQuotes]: "Yes" });
  expect(normalizeAnswerKeys({ [`"${withQuotes}"`]: "Yes" }, new Set([withQuotes]))).toEqual({
    [withQuotes]: "Yes",
  });

  for (const [answers, ids] of [
    [{ '"0"': "Literal" }, ['"0"']],
    [{ "0": "Direct", '"0"': "Quoted" }, ["0"]],
    [{ '"a\\"b"': "First", '"a"b"': "Second" }, ['a"b']],
    [{ '"99"': "Unknown" }, ["0"]],
  ] as const) {
    expect(normalizeAnswerKeys(answers, new Set(ids))).toBe(answers);
  }
});
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2ServerCommand } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  idleThreadProjection,
  liveThreadShell,
  liveThreadsLayer,
} from "../../McpToolAccess.testkit.ts";
import * as ThreadHandlers from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

it.effect.each(["archive", "unarchive"] as const)(
  "organize %s returns the lifecycle receipt and dispatches only the selected root",
  (action) =>
    Effect.gen(function* () {
      const root = ThreadId.make("root");
      const shell = liveThreadShell(root);
      const commands: OrchestrationV2ServerCommand[] = [];
      const lifecycle = {
        commandId: CommandId.make("receipt"),
        rootThreadId: root,
        affectedThreadIds: [root, ThreadId.make("child")],
        cleanup: { pendingCount: 2, failedCount: 1 },
      };
      const dependencies = Layer.mergeAll(
        NodeCrypto.layer,
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("test"),
          requestNamespace: "client:test",
          thread: undefined,
          client: { sessionId: "test", label: "Test", access: "full-access" },
          issuedAt: 0,
          capabilities: new Set(["orchestration" as const]),
        }),
        Layer.effect(
          ThreadManagement.ThreadManagementService,
          Effect.map(ThreadManagement.ThreadManagementService, (threads) => ({
            ...threads,
            getProjectThreadRecords: () => Effect.succeed(idleThreadProjection(shell)),
            dispatch: (command) => {
              commands.push(command);
              return Effect.succeed({ sequence: 17, storedEvents: [], lifecycle });
            },
          })),
        ).pipe(Layer.provide(liveThreadsLayer)),
      );
      const toolkit = yield* ThreadToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer).pipe(Layer.provide(dependencies)),
        ),
      );
      const results = yield* toolkit
        .handle("t3_thread_organize", { threadId: root, action })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
      assert.deepEqual(results.at(-1)?.result, { sequence: 17, lifecycle });
      assert.lengthOf(commands, 1);
      assert.deepInclude(commands[0], { type: `thread.${action}`, threadId: root });
    }),
);
