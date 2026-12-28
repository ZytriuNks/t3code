// oxlint-disable effecttsgo/node-builtin-import -- one synchronous probe at module load, outside any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "../HostProcess.ts";

export const linkTestDirectory = (target: string, link: string) =>
  Effect.promise(() =>
    NodeFS.promises.symlink(
      HostProcess.Platform.defaultValue() === "win32"
        ? NodePath.resolve(NodePath.dirname(link), target)
        : target,
      link,
      HostProcess.Platform.defaultValue() === "win32" ? "junction" : "dir",
    ),
  );

/** Skip symlink fixtures when unsupported; Windows requires Developer Mode or elevation. */
export const symlinksSupported: boolean = (() => {
  let directory: string | undefined;
  try {
    directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-symlink-probe-"));
    NodeFS.symlinkSync(NodePath.join(directory, "target"), NodePath.join(directory, "link"));
    return true;
  } catch {
    return false;
  } finally {
    // Cleanup EPERM/EBUSY must not fail module initialization or decide symlink support.
    try {
      if (directory !== undefined) NodeFS.rmSync(directory, { recursive: true, force: true });
    } catch {}
  }
})();

// 仅用于目标文件不会被替换的临时树。无权限的 NTFS 目录用联接，文件用硬链接；
// 只有链接两端仍是同一文件时，才向调用方报告该链接。不能用于验证跨卷或目标替换。
export function linkedFixtureFileSystem(fs: FileSystem.FileSystem) {
  if (HostProcess.Platform.defaultValue() !== "win32" || symlinksSupported) return fs;
  const files = new Map<string, string>();
  const targetOf = Effect.fnUntraced(function* (file: string) {
    const target = files.get(file);
    if (target === undefined) return undefined;
    const current = yield* fs.stat(file);
    const original = yield* fs.stat(target);
    return current.ino._tag === "Some" &&
      original.ino._tag === "Some" &&
      current.ino.value === original.ino.value &&
      current.dev === original.dev
      ? target
      : undefined;
  });
  return FileSystem.FileSystem.of({
    ...fs,
    symlink: (target, link) =>
      Effect.gen(function* () {
        if ((yield* fs.stat(target)).type === "Directory")
          return yield* linkTestDirectory(target, link);
        yield* fs.link(target, link);
        files.set(link, target);
      }),
    readLink: (file) =>
      Effect.gen(function* () {
        return (yield* targetOf(file)) ?? (yield* fs.readLink(file));
      }),
    readDirectoryEntries: (dir) =>
      Effect.gen(function* () {
        const entries = yield* fs.readDirectoryEntries(dir);
        return yield* Effect.forEach(entries, (entry) =>
          Effect.gen(function* () {
            if (entry.type !== "File" || !(yield* targetOf(NodePath.join(dir, entry.name))))
              return entry;
            return { name: entry.name, type: "SymbolicLink" as const };
          }),
        );
      }),
  });
}

// Windows 无文件符号链接权限时，用指向目标目录的真实 NTFS 联接承载文件名。
// 只适用于读取文本、解析链接和原子替换目标的用例，不能代替文件 stat 测试。
export const withLinkedTextFiles = Effect.updateService(FileSystem.FileSystem, (fs) => {
  if (HostProcess.Platform.defaultValue() !== "win32" || symlinksSupported) return fs;
  const links = new Map<string, string>();
  return FileSystem.FileSystem.of({
    ...fs,
    symlink: (target, link) =>
      Effect.promise(async () => {
        await NodeFS.promises.symlink(NodePath.dirname(target), link, "junction");
        links.set(link, NodePath.basename(target));
      }),
    readLink: (file) =>
      fs.readLink(file).pipe(
        Effect.map((target) => {
          const leaf = links.get(file);
          return leaf === undefined ? target : NodePath.join(target, leaf);
        }),
      ),
    readFileString: (file, encoding) =>
      Effect.suspend(() => {
        const leaf = links.get(file);
        return fs.readFileString(leaf === undefined ? file : NodePath.join(file, leaf), encoding);
      }),
  });
});
