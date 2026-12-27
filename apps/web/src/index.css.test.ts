// oxlint-disable-next-line effecttsgo/node-builtin-import -- Vitest's unit project stubs stylesheet imports, including ?raw.
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const css = NodeFS.readFileSync(new URL("./index.css", import.meta.url), "utf8");
const darkTheme = css.match(/@variant dark \{([\s\S]*?)\n  \}/)?.[1] ?? "";

describe("scrollbar theme tokens", () => {
  it("keeps dark scrollbar thumbs subtle until interaction", () => {
    expect(darkTheme).toContain("--app-scrollbar-thumb: rgb(255 255 255 / 8%);");
    expect(darkTheme).toContain("--app-scrollbar-thumb-hover: rgb(255 255 255 / 12%);");
  });
});
