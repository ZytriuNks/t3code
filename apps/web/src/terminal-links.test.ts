import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { describe, expect, it } from "vite-plus/test";

import {
  collectWrappedTerminalLinkLine,
  extractTerminalLinks,
  isTerminalUrl,
  resolveTerminalLinkTarget,
  type TerminalBufferLineLike,
} from "./terminal-links";

function createBufferLine(text: string, isWrapped = false): TerminalBufferLineLike {
  return {
    isWrapped,
    translateToString: (trimRight = false) => (trimRight ? text.replace(/\s+$/u, "") : text),
  };
}

describe("extractTerminalLinks", () => {
  it.each([String.raw`src\index.ts:12`, String.raw`C:\Users\Jane\project\index.ts:12`])(
    "finds Windows path %s",
    (text) => {
      const line = `error at ${text}: failed`;
      expect(extractTerminalLinks(line)).toEqual([
        { kind: "path", text, start: 9, end: 9 + text.length },
      ]);
    },
  );

  it.each(['"'])("finds paths containing spaces enclosed in %s", (quote) => {
    const text = String.raw`C:\Users\Jane Doe\project\index.ts:12:7`;
    expect(extractTerminalLinks(`see ${quote}${text}${quote}.`)).toEqual([
      { kind: "path", text, start: 5, end: 5 + text.length },
    ]);
    const atText = "src/my contact@support.vue:12:3";
    expect(extractTerminalLinks(`see ${quote}${atText}${quote}.`)).toEqual([
      { kind: "path", text: atText, start: 5, end: 5 + atText.length },
    ]);
  });

  it.each(["see README.md, Node.js v22 on 127.0.0.1:3000"])(
    "does not treat prose or unsupported locations as a path: %s",
    (line) => {
      expect(extractTerminalLinks(line)).toEqual([]);
    },
  );

  it("keeps quoted paths and URLs separate without duplicate partial paths", () => {
    const path = String.raw`C:\Jane Doe\index.ts:12`;
    const url = "https://example.com/docs";
    const line = `"${path}" ${url} src/index.ts`;
    expect(extractTerminalLinks(line)).toEqual([
      { kind: "path", text: path, start: 1, end: 1 + path.length },
      { kind: "url", text: url, start: path.length + 3, end: path.length + 3 + url.length },
      { kind: "path", text: "src/index.ts", start: line.length - 12, end: line.length },
    ]);
  });

  it("trims trailing punctuation from links", () => {
    const line = "(https://example.com/docs), ./src/main.ts:12.";
    expect(extractTerminalLinks(line)).toEqual([
      {
        kind: "url",
        text: "https://example.com/docs",
        start: 1,
        end: 25,
      },
      {
        kind: "path",
        text: "./src/main.ts:12",
        start: 28,
        end: 44,
      },
    ]);
  });

  it.each([["https://example.com/wiki/Dune_(2021)", "https://example.com/wiki/Dune_(2021)"]])(
    "trims only unbalanced closing delimiters from %s",
    (raw, text) => {
      expect(extractTerminalLinks(`see ${raw}`)).toEqual([
        { kind: isTerminalUrl(text) ? "url" : "path", text, start: 4, end: 4 + text.length },
      ]);
    },
  );

  it.each([
    "src/app/[id]/page.tsx:3:10",
    "node_modules/.pnpm/react@18.3.1/node_modules/react/index.js:12:5",
    "main.c:1:25",
  ])("keeps the complete relative path %s", (text) => {
    expect(extractTerminalLinks(`see ${text} for details`)).toEqual([
      { kind: "path", text, start: 4, end: 4 + text.length },
    ]);
  });

  it.each([["./src/a.js:1:function inner() {", "./src/a.js:1:function", "./src/a.js:1"]])(
    "keeps %s whole and offers its location as the fallback",
    (line, text, fallback) => {
      expect(extractTerminalLinks(line)).toEqual([
        {
          kind: "path",
          text,
          start: 0,
          end: text.length,
          fallback: { text: fallback, end: fallback.length },
        },
      ]);
    },
  );

  it.each([['  File "/home/dev/app/x.py", line 12, in f', "/home/dev/app/x.py"]])(
    "opens the quoted path at the line that follows it in %s",
    (line, path) => {
      const start = line.indexOf(path);
      expect(extractTerminalLinks(line)).toEqual([
        { kind: "path", text: `${path}:12`, start, end: start + path.length },
      ]);
    },
  );

  it("finds Windows absolute paths with forward slashes", () => {
    const line = "see C:/Users/someone/project/src/file.ts:42 for details";
    const path = "C:/Users/someone/project/src/file.ts:42";
    const start = line.indexOf(path);
    expect(extractTerminalLinks(line)).toEqual([
      {
        kind: "path",
        text: path,
        start,
        end: start + path.length,
      },
    ]);
  });

  it.each([["**https://example.com/docs**", "https://example.com/docs", 2]])(
    "ends a URL before the Markdown emphasis marks around it, and only those, in %s",
    (line, text, start) => {
      expect(extractTerminalLinks(line)).toEqual([
        { kind: "url", text, start, end: start + text.length },
      ]);
    },
  );

  it.each([["./main.go:10:5: undefined: x", "./main.go:10:5"]])(
    "drops the colon that ends a compiler diagnostic location in %s",
    (line, text) => {
      const start = line.indexOf(text);
      expect(extractTerminalLinks(line)).toEqual([
        { kind: "path", text, start, end: start + text.length },
      ]);
    },
  );
});

describe("collectWrappedTerminalLinkLine", () => {
  it("reconstructs a wrapped line from any physical row", () => {
    const firstSegment = "see https://example.com/a";
    const secondSegment = "/bc?x=1";
    const lines = [
      createBufferLine("prompt> "),
      createBufferLine(firstSegment),
      createBufferLine(secondSegment, true),
      createBufferLine("done"),
    ];

    const fromFirstRow = collectWrappedTerminalLinkLine(2, (index) => lines[index]);
    const fromWrappedRow = collectWrappedTerminalLinkLine(3, (index) => lines[index]);

    expect(fromFirstRow).toEqual({
      text: `${firstSegment}${secondSegment}`,
      segments: [
        {
          bufferLineNumber: 2,
          text: firstSegment,
          startIndex: 0,
          endIndex: firstSegment.length,
        },
        {
          bufferLineNumber: 3,
          text: secondSegment,
          startIndex: firstSegment.length,
          endIndex: firstSegment.length + secondSegment.length,
        },
      ],
    });
    expect(fromWrappedRow).toEqual(fromFirstRow);
  });
});

describe("resolvePathLinkTarget", () => {
  it("resolves a quoted terminal link against a Windows environment", () => {
    const [link] = extractTerminalLinks(String.raw`error at "src\my folder\index.ts":12:7`);
    expect(resolvePathLinkTarget(link?.text ?? "", String.raw`C:\Users\Jane Doe\project`)).toBe(
      String.raw`C:\Users\Jane Doe\project\src\my folder\index.ts:12:7`,
    );
  });

  it("keeps Windows absolute paths with forward slashes unchanged", () => {
    expect(
      resolvePathLinkTarget("C:/Users/julius/project/src/main.ts:12", "C:\\Users\\julius\\project"),
    ).toBe("C:/Users/julius/project/src/main.ts:12");
  });

  it("normalizes parent traversal before revealing an external Windows path", () => {
    expect(
      resolvePathLinkTarget(
        "../installers/T3-Code-T3CodeExperimental.exe",
        "D:\\Users\\julius\\t3code",
      ),
    ).toBe("D:\\Users\\julius\\installers\\T3-Code-T3CodeExperimental.exe");
  });

  it("normalizes parent traversal for POSIX paths", () => {
    expect(resolvePathLinkTarget("../outside/report.md", "/home/julius/t3code")).toBe(
      "/home/julius/outside/report.md",
    );
  });

  // regression: #13408 terminal links kept a trailing colon
  it("keeps the line and column of a compiler diagnostic", () => {
    const [link] = extractTerminalLinks("/Users/julius/project/main.c:10:5: error: expected ';'");
    expect(resolvePathLinkTarget(link?.text ?? "", "/Users/julius/project")).toBe(
      "/Users/julius/project/main.c:10:5",
    );
  });

  it.each([
    ["src/main.ts", "/repo/src/main.ts"],
    ["/repo/src/main.ts", "/repo/src/main.ts"],
    [String.raw`C:\repo\src\main.ts`, String.raw`C:\repo\src\main.ts`],
    ["app/(auth)/page.tsx", "/repo/app/(auth)/page.tsx"],
  ])("preserves a TypeScript compiler location on %s", (path, target) => {
    const text = `${path}(42,7)`;
    const links = extractTerminalLinks(`${text}: error TS2322: Type mismatch`);
    expect(links).toEqual([{ kind: "path", text: `${path}:42:7`, start: 0, end: text.length }]);
    expect(resolveTerminalLinkTarget(links[0]?.text ?? "", "/repo")).toBe(`${target}:42:7`);
  });

  it.each([
    [String.raw`PS C:\dev\folder (42,7)> `, String.raw`C:\dev\folder (42,7)`],
    // A name that itself ends with parentheses keeps them; only a diagnostic location is one.
    ["/tmp/report(42,7)", "/tmp/report(42,7)"],
  ])("preserves existing path targets in %s", (line, target) => {
    const [link] = extractTerminalLinks(line);
    expect(resolveTerminalLinkTarget(link?.text ?? "", "/repo")).toBe(target);
  });

  // The C# compiler prints a location like MSVC, so the opened path is the file it names.
  it("opens a C# compiler location as the file it names", () => {
    const printed = "src/Program.cs(3,10)";
    const [link] = extractTerminalLinks(`${printed}: error CS1002: x`);

    // The hover still spans the printed location, but the target keeps `path:line:col`.
    expect(link).toMatchObject({ kind: "path", text: "src/Program.cs:3:10", start: 0 });
    expect(link?.end).toBe(printed.length);
    expect(resolveTerminalLinkTarget(link?.text ?? "", "/repo")).toBe("/repo/src/Program.cs:3:10");
    // Dropping the position leaves the file on disk; brackets of a real path stay in it.
    expect(resolveTerminalLinkTarget(link?.text ?? "", "/repo").replace(/:\d+:\d+$/u, "")).toBe(
      "/repo/src/Program.cs",
    );
  });

  // regression: #36005 OSC 8 file URIs were joined onto the cwd as relative paths
  it("does not resolve an OSC 8 file URI target against the cwd", () => {
    expect(resolveTerminalLinkTarget("file:///var/tmp/report.txt", "/workspace/project")).toBe(
      "file:///var/tmp/report.txt",
    );
    expect(
      resolveTerminalLinkTarget("file://remote.invalid/var/tmp/report.txt", "/workspace/project"),
    ).not.toMatch(/^\/workspace\/project\//);
    expect(
      resolveTerminalLinkTarget(
        "file://myhost/var/tmp/report.txt:12#L5",
        "/workspace/project",
        "myhost",
      ),
    ).toBe("file:///var/tmp/report.txt:12#L5");
    expect(
      resolveTerminalLinkTarget(
        "file://foreign/var/tmp/report.txt:12#L5",
        "/workspace/project",
        "myhost",
      ),
    ).toBe("file://foreign/var/tmp/report.txt:12#L5");
    for (const name of ["report.txt:12-64", "report.txt:0", "report.txt:12"]) {
      const uri = `file:///var/tmp/${encodeURIComponent(name)}`;
      expect(resolveTerminalLinkTarget(uri, "/workspace/project")).toBe(uri);
    }
    expect(
      resolveTerminalLinkTarget("file:///var/tmp/report.txt:12#L5", "/workspace/project"),
    ).toBe("file:///var/tmp/report.txt:12#L5");
    expect(resolvePathLinkTarget("file:notes.md", "/workspace/project")).toBe(
      "/workspace/project/file:notes.md",
    );
  });
});
