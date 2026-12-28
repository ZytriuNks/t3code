import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../src/config.ts";
import * as DeviceService from "../src/device/DeviceService.ts";
import * as ResourceCleanup from "../src/orchestration-v2/ResourceCleanupService.ts";
import * as ThreadLifecycleResources from "../src/orchestration-v2/ThreadLifecycleResources.ts";
import * as PreviewManager from "../src/preview/Manager.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as ServerSettings from "../src/serverSettings.ts";
import * as TerminalManager from "../src/terminal/Manager.ts";
import { makeScheduledTaskServiceLayer } from "./ScheduledTaskHarness.ts";

// 让调度服务读写被测库，但不启动后台任务或第二个 outbox 消费者。
const schedules = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) => Layer.fresh(makeScheduledTaskServiceLayer({ sql }))),
);
const terminals = Layer.effect(
  TerminalManager.TerminalManager,
  Effect.flatMap(ServerConfig.ServerConfig, (config) =>
    TerminalManager.makeWithOptions({
      logsDir: config.terminalLogsDir,
      ptyAdapter: { spawn: () => Effect.die("Cleanup must not launch a terminal") },
    }),
  ),
).pipe(Layer.provide(ProcessRunner.layer));
const devices = Layer.effect(
  DeviceService.DeviceService,
  DeviceService.makeWithHosts(new Map()),
).pipe(Layer.provide(ServerSettings.layerTest()));

export const layer = ResourceCleanup.layer.pipe(
  Layer.provide(Layer.mergeAll(terminals, PreviewManager.layer, devices)),
  Layer.provide(ThreadLifecycleResources.layer),
  Layer.provide(schedules),
  Layer.provide(NodeCrypto.layer),
);
