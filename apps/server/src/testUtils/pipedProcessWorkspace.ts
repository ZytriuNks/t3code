import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { vi } from "vite-plus/test";

import * as SpawnWorker from "../process/SpawnWorker.ts";

// Windows 在子进程退出前锁住 cwd。发出停止请求后，须等实际退出再回收临时目录。
export const pipedProcessWorkspace = Effect.gen(function* () {
  const workspace = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  if (yield* HostProcess.isWindows) {
    const exits: Promise<void>[] = [];
    const spawn = SpawnWorker.spawnPiped;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.spyOn(SpawnWorker, "spawnPiped").mockImplementation((command, args, options) => {
          const child = spawn(command, args, options);
          exits.push(
            new Promise<void>((resolve) => {
              child.once("exit", () => resolve());
              // 启动失败不会发送 exit。已启动的进程仍必须等实际退出。
              child.once("error", () => {
                if (!child.spawned) resolve();
              });
            }),
          );
          return child;
        }),
      ),
      (observer) =>
        Effect.gen(function* () {
          observer.mockRestore();
          for (const exit of exits) yield* Effect.promise(() => exit);
        }),
    );
  }
  return workspace;
});
