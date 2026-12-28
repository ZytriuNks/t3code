import { ENVIRONMENT_ID } from "../../../test/fakeEnvironment";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import JSZip from "jszip";
import { RegistryContext } from "@effect/atom-react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render as renderScreen } from "../../../test/render";
import { I18nProvider } from "../../i18n/I18nProvider";
import { ComposerContextActionsContext } from "../composerContextActions";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  getCustomThemes,
  installCustomTheme,
  invalidateCustomThemes,
  parseThemeFile,
  THEME_FILE_VERSION,
  T3_CHAT_THEME,
} from "../../themePalette";
import { toastManager } from "../ui/toast";
import { FontFamilyPicker } from "./FontFamilyPicker";
import { PanelAnimationsPreview } from "./PanelAnimationsPreview";
import { TerminalFontPreview, PromptFontPreview } from "./SettingsFontPreviews";
import { ThemeEditorPanel } from "./ThemeEditorPanel";
import { ThemeLibrary } from "./ThemeSettings";
import { ThemeSearchSection } from "./ThemeSearchSection";
import { useThemeEditorStore } from "./themeEditorStore";
import "~/index.css";

const render = (ui: ReactNode) => renderScreen(ui, { locale: false });

async function setup() {
  const stack = new DisposableStack();
  await startAppLanguage("zh-CN");
  const storage = localStorage.getItem(CUSTOM_THEMES_STORAGE_KEY);
  const style = document.documentElement.getAttribute("style");
  const session = useThemeEditorStore.getState().session;
  stack.defer(() => {
    useThemeEditorStore.setState({ session });
    if (storage === null) localStorage.removeItem(CUSTOM_THEMES_STORAGE_KEY);
    else localStorage.setItem(CUSTOM_THEMES_STORAGE_KEY, storage);
    invalidateCustomThemes();
    if (style === null) document.documentElement.removeAttribute("style");
    else document.documentElement.setAttribute("style", style);
  });
  localStorage.removeItem(CUSTOM_THEMES_STORAGE_KEY);
  invalidateCustomThemes();
  useThemeEditorStore.setState({ session: null });
  const { registry } = stack.use(settingsEnvironment());
  const wrap = (node: ReactNode) => (
    <I18nProvider>
      <RegistryContext.Provider value={registry}>{node}</RegistryContext.Provider>
    </I18nProvider>
  );
  const english = () => switchAppLanguage("en");
  const owned = stack.move();
  return { wrap, english, [Symbol.dispose]: () => owned.dispose() };
}

const libraryProps = {
  initialAppearance: "dark",
  onImportOpenChange: () => undefined,
  refreshTheme: () => undefined,
  setAppearanceMode: () => true,
  setTheme: () => true,
  setThemeHalf: () => true,
  themeHalves: null,
} as const;

function themeLibrary(overrides: Partial<Parameters<typeof ThemeLibrary>[0]> = {}) {
  return (
    <ThemeLibrary
      appearanceMode="system"
      customThemes={getCustomThemes()}
      isImportOpen={false}
      theme={T3_CHAT_THEME.id}
      {...libraryProps}
      {...overrides}
    />
  );
}
function installedTheme() {
  return installCustomTheme(
    parseThemeFile({
      version: THEME_FILE_VERSION,
      id: "aurora",
      name: "Aurora",
      appearance: "dark",
      colors: { accent: "#1f6e4a" },
    }),
  );
}

describe("appearance settings localization", () => {
  it("replays the panel preview and updates its accessible action with the language", async () => {
    using fixture = await setup();
    await using screen = await render(fixture.wrap(<PanelAnimationsPreview durationMs={0} />));
    const button = screen.getByRole("button", { name: "重播面板动画预览", exact: true });
    const panel = button.element().firstElementChild!;
    await vi.waitFor(() => expect(panel.getBoundingClientRect().width).toBeGreaterThan(0));
    await button.click();
    await vi.waitFor(() => expect(panel.getBoundingClientRect().width).toBe(0));
    await button.click();
    await vi.waitFor(() => expect(panel.getBoundingClientRect().width).toBeGreaterThan(0));
    await fixture.english();
    await expect
      .element(screen.getByRole("button", { name: "Replay panel animation preview", exact: true }))
      .toBeVisible();
  });
  it("draws the terminal transcript and recreates its accessible surface when the language changes", async () => {
    using fixture = await setup();
    await using screen = await render(
      fixture.wrap(<TerminalFontPreview family="Menlo" size={12} />),
    );
    await expect
      .element(screen.getByRole("textbox", { name: "终端输入", exact: true }))
      .toBeInTheDocument();
    const scrollbar = () => screen.container.querySelector('[role="scrollbar"]');
    expect(scrollbar()?.getAttribute("aria-label")).toBe("终端回滚缓冲");
    await expect.element(screen.getByText(/vpr dev/)).toBeInTheDocument();
    await fixture.english();
    await expect
      .element(screen.getByRole("textbox", { name: "Terminal input", exact: true }))
      .toBeInTheDocument();
    expect(scrollbar()?.getAttribute("aria-label")).toBe("Terminal scrollback");
    await expect
      .element(screen.getByRole("textbox", { name: "终端输入", exact: true }))
      .not.toBeInTheDocument();
  });
  it("translates prompt preview chips while preserving paths and skill names", async () => {
    using fixture = await setup();
    const openMention = vi.fn();
    await using screen = await render(
      fixture.wrap(
        <ComposerContextActionsContext
          value={{
            environmentId: ENVIRONMENT_ID,
            openMention,
            openFile: vi.fn(),
            expandImage: vi.fn(),
            expandVideo: vi.fn(),
            openPullRequest: vi.fn(),
          }}
        >
          <PromptFontPreview />
        </ComposerContextActionsContext>,
      ),
    );
    await expect
      .element(
        screen.getByRole("button", {
          name: "预览 apps/web/src/terminal/ghostty/surface.test.ts",
          exact: true,
        }),
      )
      .toBeVisible();
    await expect
      .element(
        screen.getByRole("button", {
          name: "预览 apps/web/src/components/settings/SettingsPanels.tsx",
          exact: true,
        }),
      )
      .toBeVisible();
    const skill = screen.getByRole("button", {
      name: "技能 frontend-design。显示详情",
      exact: true,
    });
    await expect.element(skill).toBeVisible();
    const chip = skill.element();
    await skill.click();
    await expect.element(page.getByText("此技能暂无描述。", { exact: true })).toBeVisible();
    const instructions = page.getByRole("button", { name: "查看说明", exact: true });
    await expect.element(instructions).toBeVisible();
    await instructions.click();
    expect(openMention).toHaveBeenCalledExactlyOnceWith(".agents/skills/frontend-design/SKILL.md");
    expect(screen.container.textContent).toContain("surface.test.ts");
    await fixture.english();
    await expect
      .element(
        screen.getByRole("button", {
          name: "Preview apps/web/src/terminal/ghostty/surface.test.ts",
          exact: true,
        }),
      )
      .toBeVisible();
    await expect.element(chip).toHaveAccessibleName("Skill frontend-design. Show details");
    await switchAppLanguage("de");
    await expect.element(chip).toHaveAccessibleName("Skill frontend-design. Details anzeigen");
    await expect
      .element(
        screen.getByRole("button", {
          name: "Vorschau von apps/web/src/terminal/ghostty/surface.test.ts",
          exact: true,
        }),
      )
      .toBeVisible();
  });
  it("searches and selects fonts in the current language without translating family names", async () => {
    using fixture = await setup();
    const onSelect = vi.fn();
    await using screen = await render(
      fixture.wrap(
        <FontFamilyPicker
          ariaLabel="Interface font family"
          defaultFamily="Menlo"
          selectedFamily=""
          onSelect={onSelect}
        />,
      ),
    );
    await screen.getByRole("combobox", { name: "Interface font family", exact: true }).click();
    await expect.element(page.getByPlaceholder("搜索字体…", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "Menlo 默认", exact: true }))
      .toBeVisible();
    await page.getByPlaceholder("搜索字体…", { exact: true }).fill("no-such-family-xyz");
    await expect.element(page.getByText("未找到字体。", { exact: true })).toBeVisible();
    await fixture.english();
    await expect.element(page.getByPlaceholder("Search fonts…", { exact: true })).toBeVisible();
    await expect.element(page.getByText("No fonts found.", { exact: true })).toBeVisible();
    await page.getByPlaceholder("Search fonts…", { exact: true }).fill("");
    await page.getByRole("option", { name: "Menlo default", exact: true }).click();
    expect(onSelect).toHaveBeenCalledWith("");
  });
});

describe("theme workflow localization", () => {
  it("selects appearance schemes and opens the add and create workflows", async () => {
    using fixture = await setup();
    const setAppearanceMode = vi.fn(() => true);
    const onImportOpenChange = vi.fn();
    await using screen = await render(
      fixture.wrap(themeLibrary({ onImportOpenChange, setAppearanceMode })),
    );
    await screen.getByRole("button", { name: "使用深色模式", exact: true }).click();
    expect(setAppearanceMode).toHaveBeenCalledWith("dark");
    await screen.getByRole("button", { name: "添加主题", exact: true }).click();
    expect(onImportOpenChange).toHaveBeenCalledWith(true);
    await screen.getByRole("button", { name: "创建主题", exact: true }).click();
    expect(useThemeEditorStore.getState().session).toMatchObject({
      editingThemeId: null,
      initialAppearance: "dark",
    });
    await fixture.english();
    await expect
      .element(screen.getByRole("group", { name: "Appearance mode", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Follow the system appearance", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Create theme", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Add theme", exact: true }))
      .toBeVisible();
  });
  it("removes a custom theme through its localized confirmation and resets the active theme", async () => {
    using fixture = await setup();
    const theme = installedTheme();
    const setTheme = vi.fn(() => true);
    await using screen = await render(
      fixture.wrap(themeLibrary({ customThemes: [theme], setTheme, theme: theme.id })),
    );
    for (const name of ["复制 Aurora", "编辑 Aurora", "导出 Aurora", "移除 Aurora"]) {
      await expect.element(screen.getByRole("button", { name, exact: true })).toBeInTheDocument();
    }
    await screen.getByRole("button", { name: "移除 Aurora", exact: true }).click();
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect
      .element(page.getByText("随时可通过导入其 JSON 文件恢复。", { exact: true }))
      .toBeVisible();
    await page.getByRole("button", { name: "移除主题", exact: true }).click();
    expect(setTheme).toHaveBeenCalledWith("system");
    expect(getCustomThemes()).toEqual([]);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  });
  it("imports pasted JSON and reports the original theme name", async () => {
    using fixture = await setup();
    const onImportOpenChange = vi.fn();
    await using _screen = await render(
      fixture.wrap(themeLibrary({ isImportOpen: true, onImportOpenChange })),
    );
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    const json = page.getByRole("textbox", { name: "主题 JSON", exact: true });
    using toast = vi.spyOn(toastManager, "add").mockReturnValue("theme");
    expect(json.element().getAttribute("placeholder")).toContain('"name": "Rosewood"');
    await json.fill(
      JSON.stringify({
        version: THEME_FILE_VERSION,
        name: "Aurora",
        appearance: "dark",
        colors: { accent: "#1f6e4a" },
      }),
    );
    await dialog.getByRole("button", { name: "添加主题", exact: true }).click();
    expect(getCustomThemes().map((theme) => theme.label)).toEqual(["Aurora"]);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "success",
        title: "已添加 Aurora",
        description: "它现在是你的深色主题。",
      }),
    );
    expect(onImportOpenChange).toHaveBeenCalledWith(false);
  });
  it("searches, sorts and installs community themes without translating extension names", async () => {
    using fixture = await setup();
    const manifest = {
      publisher: "dracula",
      name: "theme",
      version: "1.0.0",
      license: "MIT",
      contributes: { themes: [{ label: "Dracula", uiTheme: "vs-dark", path: "./theme.json" }] },
    };
    const zip = new JSZip();
    zip.file("extension/package.json", JSON.stringify(manifest));
    zip.file(
      "extension/theme.json",
      JSON.stringify({
        colors: { "editor.background": "#282a36", "editor.foreground": "#f8f8f2" },
      }),
    );
    const vsix = await zip.generateAsync({ type: "arraybuffer" });
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", vsix));
    const checksum = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const base = "https://open-vsx.org/api/dracula/theme";
    const files = {
      manifest: `${base}/package.json`,
      download: `${base}/theme.vsix`,
      sha256: `${base}/theme.sha256`,
    };
    const queries: Array<{
      query: string | null;
      sortBy: string | null;
      signal: AbortSignal | null | undefined;
    }> = [];
    const fetch = globalThis.fetch;
    using _network = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, window.location.href);
      if (url.origin === window.location.origin) return fetch(input, init);
      if (url.origin === "https://open-vsx.org" && url.pathname === "/api/-/search") {
        queries.push({
          query: url.searchParams.get("query"),
          sortBy: url.searchParams.get("sortBy"),
          signal: init?.signal,
        });
        return Response.json({ extensions: [{ namespace: "dracula", name: "theme" }] });
      }
      if (url.href === base)
        return Response.json({
          ...manifest,
          namespace: manifest.publisher,
          displayName: "Dracula",
          downloadCount: 1_200_000,
          repository: "https://github.com/dracula/visual-studio-code",
          files,
        });
      if (url.href === files.manifest) return Response.json(manifest);
      if (url.href === files.download) return new Response(init?.method === "HEAD" ? null : vsix);
      if (url.href === files.sha256) return new Response(checksum);
      throw new Error("Unexpected theme request");
    });
    const onInstalled = vi.fn();
    await using screen = await render(
      fixture.wrap(
        <ThemeSearchSection signal={new AbortController().signal} onInstalled={onInstalled} />,
      ),
    );
    const search = screen.getByRole("searchbox", { name: "搜索 Open VSX 主题", exact: true });
    await search.fill("dracula");
    await search.click();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("button", { name: "安装 Dracula", exact: true }))
      .toBeVisible();
    expect(queries).toContainEqual({
      query: "dracula",
      sortBy: "downloadCount",
      signal: expect.any(AbortSignal),
    });
    await screen.getByRole("combobox", { name: "主题排序", exact: true }).click();
    await expect.element(page.getByRole("option", { name: "下载最多", exact: true })).toBeVisible();
    await page.getByRole("option", { name: "下载最多", exact: true }).click();
    await expect
      .element(screen.getByRole("link", { name: "查看 Dracula 的源码", exact: true }))
      .toBeVisible();
    await screen.getByRole("button", { name: "安装 Dracula", exact: true }).click();
    await vi.waitFor(() =>
      expect(onInstalled).toHaveBeenCalledWith(
        [expect.objectContaining({ id: "ovx-theme-165e74cc12a7", label: "Dracula" })],
        { updated: false },
      ),
    );
    expect(getCustomThemes().map((theme) => theme.label)).toEqual(["Dracula"]);
  });
  it("opens the color picker and filters advanced theme roles with localized controls", async () => {
    using fixture = await setup();
    await using screen = await render(
      fixture.wrap(
        <ThemeEditorPanel
          editingTheme={null}
          initialAppearance="dark"
          onOpenChange={() => undefined}
          onSaved={() => true}
          open
          restoreTheme={() => undefined}
        />,
      ),
    );
    await expect
      .element(screen.getByRole("dialog", { name: "创建主题", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByPlaceholder("例如 Rosewood", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "选择 背景 颜色", exact: true }).click();
    await expect
      .element(page.getByRole("slider", { name: "背景 色相", exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole("group", { name: "背景 饱和度与亮度", exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("HEX", { exact: true })).toBeVisible();
    await expect.element(page.getByText("RGB", { exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await screen.getByRole("switch", { name: /使用高级主题颜色/ }).click();
    await screen.getByRole("textbox", { name: "筛选颜色", exact: true }).fill("终端背景");
    await expect.element(screen.getByText("终端背景", { exact: true })).toBeVisible();
    await screen.getByRole("textbox", { name: "筛选颜色", exact: true }).fill("");
    await screen.getByRole("button", { name: "检查应用颜色", exact: true }).click();
    await expect
      .element(screen.getByRole("button", { name: "取消检查应用颜色", exact: true }))
      .toBeVisible();
    await screen.getByRole("button", { name: "取消检查应用颜色", exact: true }).click();
    await fixture.english();
    await expect
      .element(screen.getByRole("dialog", { name: "Create theme", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Inspect app colors", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Choose Background color", exact: true }))
      .toBeVisible();
  });
});
