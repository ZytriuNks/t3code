import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, expect, it } from "@effect/vitest";
import { CommandId, ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as IdAllocator from "./IdAllocator.ts";

const EVENT_UUID_V7 = /^event:[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it("keeps recovery keys stable and separates new attempts, roots and provider threads", () => {
  const { derive } = IdAllocator;
  const driver = ProviderDriverKind.make("replay");
  const threadId = ThreadId.make(`thread:provider:${"a".repeat(200)}`);
  const runId = derive.run({ threadId, ordinal: 1 });
  assert.equal(runId, `run:thread:${encodeURIComponent(threadId)}:ordinal:1`);
  const nativeThreadId = `pending:${runId}`;
  assert.equal(
    derive.providerThread({ driver, nativeThreadId }),
    `provider-thread:provider:replay:native-thread:${encodeURIComponent(nativeThreadId)}`,
  );

  const nextRunId = derive.run({ threadId, ordinal: 2 });
  const attempts = [
    derive.runAttempt({ runId, attemptOrdinal: 1 }),
    derive.runAttempt({ runId, attemptOrdinal: 2 }),
    derive.runAttempt({ runId: nextRunId, attemptOrdinal: 1 }),
  ];
  const ids = [
    ...attempts,
    ...attempts.map((attemptId) => derive.pendingProviderThread({ driver, attemptId })),
    derive.rootNode({ runId }),
    derive.rootNodeAttempt({ runId, attemptOrdinal: 2 }),
    derive.rootNodeAttempt({ runId, attemptOrdinal: 3 }),
    derive.rootNode({ runId: nextRunId }),
  ];
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.isAtMost(id.length, 40);
});

it.effect("allocates compact monotonic UUIDv7 event ids across contexts", () =>
  Effect.gen(function* () {
    const ids = yield* IdAllocator.IdAllocatorV2;
    const allocate = ids.allocate.event({
      threadId: ThreadId.make("thread:z"),
      commandId: CommandId.make("command:z"),
      providerSessionId: ProviderSessionId.make("provider-session:z"),
    });

    const first = yield* allocate;
    const second = yield* allocate;
    yield* TestClock.adjust("1 millis");
    const third = yield* ids.allocate.event({
      threadId: ThreadId.make("thread:a"),
    });

    assert.match(first, EVENT_UUID_V7);
    assert.isTrue(first < second && second < third);
  }).pipe(Effect.provide(IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)))),
);

const { derive, nativeStorageScope } = IdAllocator;
it("lifecycle session incarnations preserve legacy bytes and reuse only the same thread revision", () => {
  const providerInstanceId = ProviderInstanceId.make("codex");
  const input = { providerInstanceId };
  const incarnation = { threadId: ThreadId.make("A"), lifecycleRevision: 2 };
  const session = derive.providerSession({ ...input, incarnation });
  expect(derive.providerSession(input)).toBe("provider-session:provider-instance:codex:shared");
  expect(session).not.toBe(derive.providerSession(input));
  expect(session).toBe(derive.providerSession({ ...input, incarnation: { ...incarnation } }));
  expect(session).not.toBe(
    derive.providerSession({ ...input, incarnation: { ...incarnation, lifecycleRevision: 4 } }),
  );
  expect(session).not.toBe(
    derive.providerSession({
      ...input,
      incarnation: { ...incarnation, threadId: ThreadId.make("B") },
    }),
  );
});

it("lifecycle source tokens isolate owner generations and reuse the same incarnation", () => {
  const input = { providerInstanceId: ProviderInstanceId.make("codex") };
  const incarnation = { threadId: ThreadId.make("C"), sourceToken: "owner-generation-2" };
  const session = derive.providerSession({ ...input, incarnation });
  expect(session).toBe(derive.providerSession({ ...input, incarnation: { ...incarnation } }));
  expect(session).not.toBe(derive.providerSession(input));
  expect(session).not.toBe(
    derive.providerSession({
      ...input,
      incarnation: { ...incarnation, sourceToken: "owner-generation-4" },
    }),
  );
  expect(session).not.toBe(
    derive.providerSession({
      ...input,
      incarnation: { ...incarnation, threadId: ThreadId.make("B") },
    }),
  );
});

it("storage scopes isolate new ids while omitted scopes preserve legacy bytes", () => {
  const input = {
    driver: ProviderDriverKind.make("codex"),
    nativeThreadId: "same-id",
    providerInstanceId: ProviderInstanceId.make("codex"),
  };
  expect(derive.providerThread(input)).toBe(
    "provider-thread:provider:codex:provider-instance:codex:native-thread:same-id",
  );
  expect(derive.threadFromProviderThread(input)).toBe(
    "thread:provider:codex:provider-instance:codex:native-thread:same-id",
  );
  expect(derive.providerThread({ ...input, storageScope: "scope-X" })).not.toBe(
    derive.providerThread({ ...input, storageScope: "scope-Y" }),
  );
  expect(derive.threadFromProviderThread({ ...input, storageScope: "scope-X" })).not.toBe(
    derive.threadFromProviderThread({ ...input, storageScope: "scope-Y" }),
  );
});

it("storage identity hashes canonical evidence without exposing paths", () => {
  const input = {
    driver: ProviderDriverKind.make("codex"),
    nativeId: "same",
    storage: { type: "resolved" as const, canonicalRoot: "/private/store/X" },
  };
  const scope = nativeStorageScope(input);
  expect(scope).toMatch(/^[0-9a-f]{64}$/);
  expect(nativeStorageScope(input)).toBe(scope);
  expect(
    nativeStorageScope({
      ...input,
      storage: { type: "resolved", canonicalRoot: "/private/store/Y" },
    }),
  ).not.toBe(scope);
  expect(
    nativeStorageScope({
      ...input,
      storage: { type: "unresolved", reason: "legacy_missing_locator" },
    }),
  ).toBeUndefined();
  expect(derive.providerThread({ driver: input.driver, nativeThreadId: "native/id" })).toBe(
    "provider-thread:provider:codex:native-thread:native%2Fid",
  );
  expect(
    derive.threadFromProviderThread({ driver: input.driver, nativeThreadId: "native/id" }),
  ).toBe("thread:provider:codex:native-thread:native%2Fid");
});
