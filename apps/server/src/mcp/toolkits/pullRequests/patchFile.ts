import type { PullRequestOmittedFileStat } from "@t3tools/contracts/pullRequest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeModule from "node:module";
import * as NodeUtil from "node:util";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { parseDiffFilePaths } from "@t3tools/source-control-core/server/diffFileRevisions";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";

/** Up to this size the patch costs less inline than the extra call that reads it from a file. */
export const INLINE_PATCH_MAX_CHARS = 16_000;

const PATCH_FILE_MAX_AGE = Duration.days(1);

class WindowsPrivateFileAclError extends Schema.TaggedError<WindowsPrivateFileAclError>()(
  "WindowsPrivateFileAclError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not apply a private Windows file ACL.";
  }
}

// Build the descriptor before CREATE_NEW: changing a published file's ACL cannot revoke an open reader.
const windowsFileApi = () => {
  const koffi = NodeModule.createRequire(import.meta.url)("koffi") as typeof import("koffi");
  const kernel = koffi.load("kernel32.dll");
  const attributes = koffi.struct({ length: "uint32", descriptor: "void *", inherit: "int32" });
  const convert = koffi
    .load("advapi32.dll")
    .func("__stdcall", "ConvertStringSecurityDescriptorToSecurityDescriptorW", "int32", [
      "str16",
      "uint32",
      koffi.out(koffi.pointer("void *")),
      "void *",
    ]);
  const free = kernel.func("__stdcall", "LocalFree", "void *", ["void *"]);
  const close = kernel.func("__stdcall", "CloseHandle", "int32", ["intptr_t"]);
  const create = NodeUtil.promisify(
    kernel.func("__stdcall", "CreateFileW", "intptr_t", [
      "str16",
      "uint32",
      "uint32",
      koffi.pointer(attributes),
      "uint32",
      "uint32",
      "void *",
    ]).async,
  );
  const volume = NodeUtil.promisify(
    kernel.func("__stdcall", "GetVolumeInformationByHandleW", "int32", [
      "intptr_t",
      "void *",
      "uint32",
      "void *",
      "void *",
      koffi.out(koffi.pointer("uint32")),
      "void *",
      "uint32",
    ]).async,
  );
  return async (file: string) => {
    const descriptor: [unknown] = [null];
    // Protected DACL: Owner Rights, SYSTEM and local administrators only.
    if (!convert("D:P(A;;FA;;;OW)(A;;FA;;;SY)(A;;FA;;;BA)", 1, descriptor, null)) {
      throw new Error("Could not build a private Windows file security descriptor.");
    }
    try {
      // Share read/write but not delete, pinning the new file until the writer closes.
      const security = { length: koffi.sizeof(attributes), descriptor: descriptor[0], inherit: 0 };
      const FILE_READ_ATTRIBUTES = 0x80;
      const FILE_SHARE_READ_WRITE = 3;
      const CREATE_NEW = 1;
      const FILE_ATTRIBUTE_NORMAL = 0x80;
      const handle = await create(
        file,
        FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ_WRITE,
        security,
        CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL,
        null,
      );
      if (handle === -1 || handle === -1n) throw new Error("Could not create private patch.");
      try {
        const flags: [number] = [0];
        // Volumes without FILE_PERSISTENT_ACLS can silently ignore the descriptor.
        const FILE_PERSISTENT_ACLS = 8;
        if (
          !(await volume(handle, null, 0, null, null, flags, null, 0)) ||
          !(flags[0] & FILE_PERSISTENT_ACLS)
        ) {
          throw new Error("Patch storage does not support persistent ACLs.");
        }
        return () => {
          close(handle);
        };
      } catch (cause) {
        close(handle);
        throw cause;
      }
    } finally {
      free(descriptor[0]);
    }
  };
};
let createWindowsPatch: ReturnType<typeof windowsFileApi> | undefined;

const openPrivatePatch = Effect.fn("PullRequestsToolkit.openPrivatePatch")(function* (
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* HostProcess.isWindows)) return yield* fs.open(file, { flag: "wx", mode: 0o600 });
  yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () => (createWindowsPatch ??= windowsFileApi())(file),
      catch: (cause) => new WindowsPrivateFileAclError({ cause }),
    }),
    (release) => Effect.sync(release),
  );
  return yield* fs.open(file, { flag: "r+" });
});

/** `git diff --numstat` lines for a patch, then the files the host left out of it. */
export function patchFiles(
  patch: string,
  omitted: ReadonlyArray<PullRequestOmittedFileStat> = [],
): string {
  const lines: string[] = [];
  for (const section of patch.split(/^(?=diff --git )/m)) {
    const hunks = section.search(/^@@ /m);
    const [file] = parseDiffFilePaths(hunks === -1 ? section : section.slice(0, hunks));
    if (file === undefined) continue;
    const { oldPath, newPath } = file;
    const path =
      oldPath !== null && newPath !== null && oldPath !== newPath
        ? `${oldPath} => ${newPath}`
        : (newPath ?? oldPath);
    const body = hunks === -1 ? "" : section.slice(hunks);
    lines.push(`${body.match(/^\+/gm)?.length ?? 0}\t${body.match(/^-/gm)?.length ?? 0}\t${path}`);
  }
  for (const { additions, deletions, path } of omitted) {
    lines.push(`${additions}\t${deletions}\t${path} (not in the patch)`);
  }
  return lines.join("\n");
}

/** The head commit is in the name, so a patch saved before a push cannot pass for the current one. */
export const patchFileName = (input: {
  readonly repository: string;
  readonly number: number;
  readonly headSha: string | null;
  readonly cursor: string | undefined;
}) =>
  `${[
    input.repository,
    input.number,
    input.headSha?.slice(0, 12) ?? "unknown-head",
    ...(input.cursor === undefined ? [] : ["from", input.cursor]),
  ]
    .join("-")
    .replace(/[^\w.-]+/g, "-")
    .slice(-200)}.patch`;

const removeOldPatches = Effect.fn("PullRequestsToolkit.removeOldPatches")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const now = yield* Clock.currentTimeMillis;
  yield* Effect.forEach(
    yield* fs.readDirectory(dir),
    (name) => {
      const file = path.join(dir, name);
      return fs.stat(file).pipe(
        Effect.flatMap(({ mtime }) =>
          Option.isSome(mtime) &&
          now - mtime.value.getTime() > Duration.toMillis(PATCH_FILE_MAX_AGE)
            ? fs.remove(file, { recursive: true, force: true })
            : Effect.void,
        ),
        Effect.ignore,
      );
    },
    { discard: true, concurrency: 4 },
  );
});

/**
 * Saves a patch where the agent's own tools can read it. The folder is inside `attachmentsDir`
 * because that is the folder outside the workspace that T3 already lets Claude and Antigravity read
 * without an approval; attachment URLs only resolve files directly in it, so none reaches a patch.
 */
export const savePatch = Effect.fn("PullRequestsToolkit.savePatch")(function* (
  attachmentsDir: string,
  fileName: string,
  patch: string,
) {
  const path = yield* Path.Path;
  const dir = path.join(attachmentsDir, "pull-request-diffs");
  const filePath = path.join(dir, fileName);
  yield* writeFileStringAtomically({ filePath, contents: patch, openTempFile: openPrivatePatch });
  yield* removeOldPatches(dir).pipe(Effect.ignore({ log: true }));
  return filePath;
});
