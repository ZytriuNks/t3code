// oxlint-disable effecttsgo/node-builtin-import -- Spawns a real process that holds the ownership lock.
import * as NodeChildProcess from "node:child_process";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { vi } from "vite-plus/test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopHomeOwner from "./DesktopHomeOwner.ts";

const withTempHome = <A, E>(
  run: (
    userdata: string,
  ) => Effect.Effect<
    A,
    E,
    DesktopEnvironment.DesktopEnvironment | FileSystem.FileSystem | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-desktop-home-owner-" });
    yield* fs.makeDirectory(`${home}/userdata`, { recursive: true });
    return yield* run(`${home}/userdata`).pipe(
      Effect.provide(
        DesktopEnvironment.layer({
          dirname: "/repo/apps/desktop/src",
          homeDirectory: home,
          platform: "linux",
          processArch: "x64",
          appVersion: "0.0.0",
          appPath: "/repo",
          isPackaged: true,
          resourcesPath: "/missing/resources",
          runningUnderArm64Translation: false,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(NodeServices.layer, DesktopConfig.layerTest({ T3CODE_HOME: home })),
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer));

describe("DesktopHomeOwner.awaitHomeOwnershipRelease", () => {
  it.effect("waits for a shutting-down owner to release the lock, then gives up", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        assert.isTrue(yield* DesktopHomeOwner.awaitHomeOwnershipRelease());

        const lock = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        lock.exec("BEGIN EXCLUSIVE;");
        const released = yield* Effect.forkChild(DesktopHomeOwner.awaitHomeOwnershipRelease());
        yield* TestClock.adjust("5 seconds");
        lock.close();
        yield* TestClock.adjust("1 second");
        assert.isTrue(yield* Fiber.join(released));

        const held = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        held.exec("BEGIN EXCLUSIVE;");
        const owned = yield* Effect.forkChild(DesktopHomeOwner.awaitHomeOwnershipRelease());
        yield* TestClock.adjust("1 minute");
        assert.isFalse(yield* Fiber.join(owned));
        held.close();
      }),
    ),
  );
});

// MSYS ps cannot identify a native Node PID. Serve just this child's argv for the exact ps query.
const installOwnerPs = Effect.fnUntraced(function* (owner: NodeChildProcess.ChildProcess) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-owner-ps-" });
  yield* fs.writeFileString(
    path.join(cwd, "ps.cjs"),
    `
if (process.argv.slice(2).join(" ") !== "-ww -o args= -p ${owner.pid}") process.exit(1);
console.log(${JSON.stringify(owner.spawnargs.join(" "))});
`,
  );
  yield* fs.writeFileString(
    path.join(cwd, "sea.json"),
    JSON.stringify({ main: "ps.cjs", output: "ps.exe", disableExperimentalSEAWarning: true }),
  );
  yield* Effect.promise(() =>
    NodeUtil.promisify(NodeChildProcess.execFile)(process.execPath, ["--build-sea=sea.json"], {
      cwd,
    }),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.stubEnv("PATH", cwd)),
    () => Effect.sync(() => vi.unstubAllEnvs()),
  );
});

// A process holding the ownership lock with the command line the SSH launch script starts.
const spawnSshLaunchedOwner = (userdata: string) =>
  Effect.gen(function* () {
    const owner = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const child = NodeChildProcess.spawn(
          process.execPath,
          [
            "-e",
            `const db = new (require("node:sqlite").DatabaseSync)(${JSON.stringify(`${userdata}/server-owner.sqlite`)}); db.exec("BEGIN EXCLUSIVE"); console.log("held"); setInterval(() => {}, 1000);`,
            "serve",
            "--host",
            "127.0.0.1",
            "--port",
            "3999",
          ],
          { stdio: ["ignore", "pipe", "inherit"] },
        );
        await new Promise((resolve) => child.stdout.once("data", resolve));
        return child;
      }),
      (child) =>
        Effect.promise(async () => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
          child.kill("SIGKILL");
          await exited;
        }),
    );
    if (yield* HostProcess.isWindows) yield* installOwnerPs(owner);
    const kill = yield* Effect.acquireRelease(
      Effect.sync(() => vi.spyOn(process, "kill")),
      (spy) => Effect.sync(() => spy.mockRestore()),
    );
    const expectStopped = Effect.gen(function* () {
      assert.deepEqual(
        kill.mock.calls.filter(([pid, signal]) => pid === owner.pid && signal !== 0),
        [[owner.pid, "SIGTERM"]],
      );
      if (owner.exitCode === null && owner.signalCode === null) {
        yield* Effect.promise(() => new Promise((resolve) => owner.once("exit", resolve)));
      }
      if (yield* HostProcess.isWindows) assert.strictEqual(owner.exitCode, 1);
      else assert.strictEqual(owner.signalCode, "SIGTERM");
    });
    return { owner, expectStopped };
  });

describe("DesktopHomeOwner.reclaimHomeFromSshServer", () => {
  it.live("stops only a same-or-older server launched over SSH and holds the launch lock", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = userdata.slice(0, -"/userdata".length);
        const path = yield* Path.Path;
        const { owner, expectStopped } = yield* spawnSshLaunchedOwner(userdata);
        const writeRuntime = (serverVersion: string) =>
          fs.writeFileString(
            `${userdata}/server-runtime.json`,
            JSON.stringify({ version: 1, pid: owner.pid, port: 3999, serverVersion }),
          );
        yield* writeRuntime("0.0.0");
        assert.isFalse(yield* DesktopHomeOwner.reclaimHomeFromSshServer());

        yield* fs.makeDirectory(`${home}/ssh-launch/key`, { recursive: true });
        yield* fs.writeFileString(`${home}/ssh-launch/key/managed`, "managed\n");
        yield* fs.writeFileString(`${home}/ssh-launch/key/pid`, `${owner.pid}\n`);
        yield* writeRuntime("0.0.1");
        assert.isFalse(yield* DesktopHomeOwner.reclaimHomeFromSshServer());
        assert.isNull(owner.exitCode ?? owner.signalCode);

        yield* writeRuntime("0.0.0");
        const launchLock = path.join(home, "ssh-launch", ".launch.lock");
        const lockRemoved = yield* Deferred.make<void>();
        const reclaimed = yield* DesktopHomeOwner.reclaimHomeFromSshServer().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            remove: (path, options) =>
              fs
                .remove(path, options)
                .pipe(
                  Effect.tap(() =>
                    path === launchLock ? Deferred.succeed(lockRemoved, undefined) : Effect.void,
                  ),
                ),
          }),
        );
        assert.isTrue(reclaimed);
        yield* expectStopped;
        assert.strictEqual(yield* fs.readFileString(launchLock), `${process.pid}\n`);

        const backend = yield* Effect.acquireRelease(
          Effect.sync(() => new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`)),
          (db) => Effect.sync(() => db.close()),
        );
        backend.exec("BEGIN EXCLUSIVE;");
        yield* Deferred.await(lockRemoved);
        assert.isFalse(yield* fs.exists(launchLock));
      }).pipe(Effect.scoped),
    ),
  );
});

describe("DesktopHomeOwner.awaitHomeAvailable", () => {
  it.live("reclaims a server launched over SSH that records itself while startup waits", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = userdata.slice(0, -"/userdata".length);
        const runtimePath = (yield* Path.Path).join(userdata, "server-runtime.json");
        const { owner, expectStopped } = yield* spawnSshLaunchedOwner(userdata);
        yield* fs.makeDirectory(`${home}/ssh-launch/key`, { recursive: true });
        yield* fs.writeFileString(`${home}/ssh-launch/key/managed`, "managed\n");
        yield* fs.writeFileString(`${home}/ssh-launch/key/pid`, `${owner.pid}\n`);
        const runtime = JSON.stringify({
          version: 1,
          pid: owner.pid,
          port: 3999,
          serverVersion: "0.0.0",
        });

        // The server writes its runtime metadata only after the first reclaim attempt found none.
        const available = yield* DesktopHomeOwner.awaitHomeAvailable().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            readFileString: (file, encoding) =>
              fs
                .readFileString(file, encoding)
                .pipe(
                  Effect.tapError(() =>
                    file === runtimePath ? fs.writeFileString(runtimePath, runtime) : Effect.void,
                  ),
                ),
          }),
        );
        assert.isTrue(available);
        yield* expectStopped;
      }).pipe(Effect.scoped),
    ),
  );
});

describe("DesktopHomeOwner.homeOwnedMessage", () => {
  it("gives a background service owner a stop command that names the T3 home", () => {
    const message = DesktopHomeOwner.homeOwnedMessage(
      Option.some({ pid: 24684, port: 3773, serviceManaged: true, serverVersion: "0.1.16" }),
      "C:\\Users\\me\\.t3",
    );
    assert.match(message, /t3 service uninstall --base-dir \S+/);
    assert.include(message, 't3 service uninstall --base-dir "C:\\Users\\me\\.t3"');
  });

  it("names a known home when no owner is recorded, and stays generic when the home is unknown", () => {
    assert.include(
      DesktopHomeOwner.unknownHomeOwnerMessage("/home/me/.t3"),
      '`--base-dir "/home/me/.t3"`',
    );
    assert.notInclude(DesktopHomeOwner.unknownHomeOwnerMessage(null), '--base-dir "');
  });
});
