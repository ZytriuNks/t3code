import { assert, it } from "@effect/vitest";
import { CodexSettings } from "@t3tools/contracts/settings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  codexTransportError,
  makeFakeCodexClient,
  type FakeCodexClientController,
} from "./CodexFakeClient.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { makeCodexManagedClientV2 } from "./CodexManagedClientV2.ts";

const decodeCodexSettings = Schema.decodeEffect(CodexSettings);

it.effect(
  "rotates the managed process before a turn, rebinds handlers and resumes its native thread",
  () =>
    Effect.gen(function* () {
      let revision = "fixture-first";
      const opened: string[] = [];
      const closed: string[] = [];
      const requests: string[] = [];
      const resumeRequests: unknown[] = [];
      const resumeParams = {
        threadId: "native-thread",
        cwd: "/current-worktree",
        model: "current-model",
        config: {
          mcp_servers: {
            "t3-code": {
              url: "http://127.0.0.1:1234/mcp",
              http_headers: { Authorization: "Bearer fixture-only" },
            },
          },
        },
      };
      const controllers: FakeCodexClientController[] = [];
      const notifications: string[] = [];
      const registrations: string[] = [];
      const scope = yield* Scope.fork(yield* Scope.Scope, "sequential");
      const settings = yield* decodeCodexSettings({});
      const managedSettings = yield* decodeCodexSettings({
        binaryPath: "managed-codex",
      });
      const managed = yield* makeCodexManagedClientV2({
        input: {
          instanceId: ProviderInstanceId.make("managed"),
          providerSessionId: ProviderSessionId.make("session"),
          threadId: ThreadId.make("thread"),
          runtimePolicy: {
            cwd: "/fixture",
            runtimeMode: "full-access",
            interactionMode: "default",
          },
          settings,
          environment: {},
        },
        resolveRuntime: Effect.sync(() => ({
          config: managedSettings,
          environment: { ACCESS_TOKEN: revision },
          revision,
        })),
        withAccess: (effect) => effect,
        initializeParams: {
          clientInfo: { name: "managed-fixture", version: "0.1.0" },
          capabilities: { experimentalApi: true },
        },
        factory: {
          open: (input) =>
            Effect.gen(function* () {
              const token = input.environment.ACCESS_TOKEN!;
              opened.push(token);
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  closed.push(token);
                }),
              );
              const { client, controller } = yield* makeFakeCodexClient({
                onRequest: (method, payload, _controller, reply) => {
                  requests.push(`${token}:${method}`);
                  if (method === "thread/resume") {
                    resumeRequests.push(payload);
                    if (token === "fixture-rejected")
                      return Effect.fail(codexTransportError("resume failed"));
                  }
                  return reply();
                },
              });
              controllers.push(controller);
              const observed: typeof client = {
                ...client,
                handleServerNotification: (method, handler) =>
                  client.handleServerNotification(method, handler).pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        registrations.push(`${token}:${method}`);
                      }),
                    ),
                  ),
              };
              return {
                ...observed,
                windowsShellThreads: Effect.succeed([token]),
                watchProgram: Effect.succeed(Effect.succeed(token === "fixture-second")),
              };
            }),
        },
      }).pipe(Effect.provideService(Scope.Scope, scope));
      const exit = yield* managed.client.awaitTermination.pipe(
        Effect.flip,
        Effect.forkScoped({ startImmediately: true }),
      );
      const programReplaced = yield* managed.client.watchProgram!;
      assert.isFalse(yield* programReplaced);
      assert.deepEqual(yield* managed.client.windowsShellThreads!, ["fixture-first"]);
      yield* managed.client.handleServerNotification("error", (event) =>
        Effect.sync(() => {
          notifications.push(event.error.message);
        }),
      );
      const emit = (index: number) =>
        controllers[index]!.emitError({
          threadId: "native-thread",
          turnId: "native-turn",
          message: opened[index]!,
          willRetry: false,
        });
      yield* emit(0);
      yield* managed.refresh(resumeParams, true);
      assert.deepEqual(opened, ["fixture-first"]);
      revision = "fixture-second";
      const busy = yield* managed.refresh(resumeParams, false).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(busy));
      assert.deepEqual(closed, []);
      yield* managed.refresh(resumeParams, true);
      assert.deepEqual(resumeRequests, [{ ...resumeParams, excludeTurns: true }]);
      assert.deepEqual(opened, ["fixture-first", "fixture-second"]);
      assert.deepEqual(registrations, ["fixture-first:error", "fixture-second:error"]);
      yield* emit(1);
      assert.deepEqual(notifications, ["fixture-first", "fixture-second"]);
      assert.deepEqual(requests, ["fixture-second:initialize", "fixture-second:thread/resume"]);
      assert.deepEqual(closed, ["fixture-first"]);
      revision = "fixture-rejected";
      assert.isTrue(Exit.isFailure(yield* Effect.exit(managed.refresh(resumeParams, true))));
      assert.deepEqual(closed, ["fixture-first", "fixture-rejected"]);
      // 适配器只订阅一次。已关闭的旧进程和未完成接管的候选都不能使当前会话退休。
      const failure = codexTransportError("current process exited");
      yield* controllers[0]!.crash(codexTransportError("previous process exited"));
      yield* controllers[2]!.crash(codexTransportError("rejected process exited"));
      yield* controllers[1]!.crash(failure);
      const observed = yield* Fiber.join(exit);
      assert.deepEqual(
        {
          currentExit: observed === failure,
          workers: yield* managed.client.windowsShellThreads!,
          replaced: yield* programReplaced,
        },
        { currentExit: true, workers: ["fixture-second"], replaced: true },
      );
      yield* Scope.close(scope, Exit.void);
      assert.deepEqual(closed, ["fixture-first", "fixture-rejected", "fixture-second"]);
    }).pipe(Effect.scoped),
);
