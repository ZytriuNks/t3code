// oxlint-disable effecttsgo/node-builtin-import -- These functions run on Node's filesystem.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { expect, it } from "vite-plus/test";

import { copiedFileName, hostFileOutsideState } from "./copyFilePaths.ts";

it("turns any remote name into one safe path segment", () => {
  const names = (platform: NodeJS.Platform, ...values: string[]) =>
    values.map((name) => copiedFileName(name, platform));
  expect(names("linux", "..", "", "../../a.sh", "a\\b:c.txt", `${"é".repeat(200)}.apk`)).toEqual([
    "file",
    "file",
    ".._.._a.sh",
    "a\\b:c.txt",
    `${"é".repeat(125)}.apk`,
  ]);
  expect(
    names(
      "win32",
      "..\\..\\x.exe",
      "a.txt:stream",
      "nul.txt",
      "nul ",
      "COM¹.txt",
      "report. ",
      "..",
    ),
  ).toEqual([".._.._x.exe", "a.txt_stream", "_nul.txt", "_nul", "_COM¹.txt", "report", "file"]);
});

it("vouches only for regular files outside T3's own state", async () => {
  await using directory = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "t3-copy-file-"),
  );
  const root = await NodeFSP.realpath(directory.path);
  const stateDir = NodePath.join(root, "userdata");
  const file = NodePath.join(root, "report.txt");
  const secret = NodePath.join(stateDir, "statev2.sqlite");
  const viaDirectory = HostProcess.Platform.defaultValue() === "win32" && !symlinksSupported;
  const alias = NodePath.join(root, "linked-state");
  const link = viaDirectory
    ? NodePath.join(alias, NodePath.basename(secret))
    : NodePath.join(root, "link.txt");
  await NodeFSP.mkdir(stateDir);
  await NodeFSP.writeFile(file, "report");
  await NodeFSP.writeFile(secret, "secret");
  if (viaDirectory) await NodeFSP.symlink(stateDir, alias, "junction");
  else await NodeFSP.symlink(secret, link);
  expect(await NodeFSP.realpath(link)).toBe(secret);

  expect(await hostFileOutsideState(file, stateDir)).toBe(file);
  for (const refused of [secret, link, root, `/${file}`, "report.txt", `${file}.missing`]) {
    expect(await hostFileOutsideState(refused, stateDir)).toBeNull();
  }
});
