import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "../HostProcess.ts";
import { linkTestDirectory } from "./symlinks.ts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

// 测试的是 POSIX 启动器格式。Windows 上保留磁盘文件和目录联接，并按 POSIX 方式
// 记录 NTFS 没有的执行位及文件链接文本（包括悬空链接和环）。替换后旧文件身份失效。
const posixFiles = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const host = yield* Path.Path;
    const path = yield* Path.Path.pipe(Effect.provide(NodePath.layerPosix));
    const unix = (file: string) => {
      const absolute = host.resolve(file);
      const rooted = absolute.slice(2).replaceAll("\\", "/");
      if (host.resolve(rooted) !== absolute)
        throw new Error("Expected a temporary path on the test drive");
      return rooted;
    };
    const links = new Map<string, { target: string; inode: bigint }>();
    const modes = new Map<string, number>();
    const real = (file: string) => fs.realPath(file).pipe(Effect.map(unix));
    const linkOf = Effect.fnUntraced(function* (file: string) {
      const canonical = yield* real(file);
      const link = links.get(canonical);
      if (!link || Option.getOrNull((yield* fs.stat(file)).ino) !== link.inode) return undefined;
      return link.target;
    });
    const realPath = Effect.fnUntraced(function* (file: string) {
      let canonical = yield* real(file);
      const visited = new Set<string>();
      while (!visited.has(canonical)) {
        visited.add(canonical);
        const target = yield* linkOf(canonical);
        if (target === undefined) return canonical;
        canonical = yield* real(path.resolve(path.dirname(canonical), target));
      }
      throw new Error("Circular link in CLI fixture");
    });
    return FileSystem.FileSystem.of({
      ...fs,
      makeTempDirectoryScoped: (options) =>
        fs.makeTempDirectoryScoped(options).pipe(Effect.map(unix)),
      realPath,
      // 悬空链接仍能 readLink，但不能把保存链接文本的占位文件当作有效目标。
      exists: (file) =>
        links.has(file)
          ? realPath(file).pipe(
              Effect.as(true),
              Effect.catchIf(
                (error) => error.reason._tag === "NotFound",
                () => Effect.succeed(false),
              ),
            )
          : fs.exists(file),
      symlink: (target, link) =>
        Effect.gen(function* () {
          const file = path.resolve(path.dirname(link), target);
          const info = yield* fs.stat(file).pipe(Effect.option);
          if (Option.isSome(info) && info.value.type === "Directory")
            return yield* linkTestDirectory(file, link);
          if (Option.isSome(info)) yield* fs.link(file, link);
          else yield* fs.writeFileString(link, target, { flag: "wx" });
          links.set(yield* real(link), {
            target,
            inode: Option.getOrThrow((yield* fs.stat(link)).ino),
          });
        }),
      readLink: (file) =>
        Effect.gen(function* () {
          return (yield* linkOf(file)) ?? (yield* fs.readLink(file).pipe(Effect.map(unix)));
        }),
      writeFileString: (file, contents, options) =>
        fs
          .writeFileString(file, contents, options)
          .pipe(Effect.tap(() => Effect.sync(() => modes.set(file, options?.mode ?? 0o644)))),
      chmod: (file, mode) =>
        fs.chmod(file, mode).pipe(Effect.tap(() => Effect.sync(() => modes.set(file, mode)))),
      stat: (file) =>
        Effect.gen(function* () {
          const info = yield* fs.stat(file);
          if (info.type !== "File") return info;
          const mode = modes.get(yield* realPath(file));
          return mode === undefined ? info : { ...info, mode };
        }),
    });
  }),
).pipe(Layer.provide(NodeServices.layer));

export const layerPosixLaunchers =
  HostProcess.Platform.defaultValue() === "win32"
    ? Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, posixFiles)
    : NodeServices.layer;
