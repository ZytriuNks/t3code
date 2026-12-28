import "../../../test/withoutLocalDiscovery";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { RegistryContext } from "@effect/atom-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { startAppLanguage } from "../../../test/appLocale";
import { act, render as renderScreen } from "../../../test/render";
import { readThemeHalves, readThemePreference, refreshTheme, setTheme } from "../../hooks/useTheme";
import { I18nProvider } from "../../i18n/I18nProvider";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  getThemeColorVariable,
  getThemeDefinition,
  getThemeModes,
  installCustomTheme,
  invalidateCustomThemes,
  parseThemeFile,
  removeCustomTheme,
  T3_CHAT_THEME,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FILE_VERSION,
  THEME_HALVES_STORAGE_KEY,
  themeColorToHex,
  updateCustomTheme,
  type ThemeAppearance,
} from "../../themePalette";
import { useThemeEditorStore } from "./themeEditorStore";
import { toastManager } from "../ui/toast";
import { ThemeEditorHost } from "./ThemeEditorHost";
import "~/index.css";

const themeKey = "t3code:theme";

const render = (ui: Parameters<typeof renderScreen>[0]) => renderScreen(ui, { locale: false });

async function setup(language: "en" | "zh-CN" = "zh-CN") {
  using stack = new DisposableStack();
  await startAppLanguage(language);

  const keys = [
    CUSTOM_THEMES_STORAGE_KEY,
    themeKey,
    THEME_APPEARANCE_MODE_STORAGE_KEY,
    THEME_HALVES_STORAGE_KEY,
  ];
  const storage = new Map(keys.map((key) => [key, localStorage.getItem(key)]));
  const root = document.documentElement;
  const style = root.getAttribute("style");
  const session = useThemeEditorStore.getState().session;
  stack.defer(() => {
    useThemeEditorStore.setState({ session });
    for (const [key, value] of storage) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    invalidateCustomThemes();
    refreshTheme();
    if (style === null) root.removeAttribute("style");
    else root.setAttribute("style", style);
  });
  for (const key of keys) localStorage.removeItem(key);
  localStorage.setItem(THEME_APPEARANCE_MODE_STORAGE_KEY, "dark");
  invalidateCustomThemes();
  refreshTheme();
  useThemeEditorStore.setState({ session: null });
  const registry = AtomRegistry.make();
  stack.defer(() => registry.dispose());
  const view = () => (
    <I18nProvider>
      <RegistryContext.Provider value={registry}>
        <ThemeEditorHost />
      </RegistryContext.Provider>
    </I18nProvider>
  );
  const open = (
    editingThemeId: string | null = null,
    seedThemeId: string | null = null,
    appearance: ThemeAppearance = "dark",
  ) =>
    act(() =>
      useThemeEditorStore.getState().openThemeEditor({
        editingThemeId,
        seedThemeId,
        seedName: null,
        initialAppearance: appearance,
      }),
    );
  const owned = stack.move();
  return { view, open, [Symbol.dispose]: () => owned.dispose() };
}
function storedTheme(appearance: ThemeAppearance = "dark") {
  return installCustomTheme(
    parseThemeFile({
      version: THEME_FILE_VERSION,
      id: "aurora",
      name: "Aurora",
      appearance,
      colors: { accent: "#1f6e4a" },
    }),
  );
}

describe("ThemeEditorHost", () => {
  it.each(["editingTheme", "seedTheme"] as const)(
    "reopens a %s with colors saved since its previous session",
    async (field) => {
      using fixture = await setup();
      const { open, view } = fixture;
      const theme = storedTheme();
      await open(
        field === "editingTheme" ? theme.id : null,
        field === "seedTheme" ? theme.id : null,
      );
      await using screen = await render(view());
      await expect.element(screen.getByRole("dialog")).toBeVisible();
      expect((screen.container.querySelector("#accent-hex") as HTMLInputElement).value).toBe(
        "#1f6e4a",
      );
      await act(() =>
        updateCustomTheme({ ...theme, colors: { ...theme.colors, accent: "#7241b8" } }),
      );
      await screen.getByRole("button", { name: "关闭主题编辑器", exact: true }).click();
      await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
      await open(
        field === "editingTheme" ? theme.id : null,
        field === "seedTheme" ? theme.id : null,
      );
      await expect.element(screen.getByRole("dialog")).toBeVisible();
      expect((screen.container.querySelector("#accent-hex") as HTMLInputElement).value).toBe(
        "#7241b8",
      );
    },
  );
  it("creates a new theme when the edited theme is removed from the library", async () => {
    using fixture = await setup();
    const theme = storedTheme();
    await fixture.open(theme.id);
    await using screen = await render(fixture.view());
    await expect
      .element(screen.getByRole("heading", { name: "编辑主题", exact: true }))
      .toBeVisible();
    await act(() => removeCustomTheme(theme.id));
    await expect
      .element(screen.getByRole("heading", { name: "创建主题", exact: true }))
      .toBeVisible();
    await screen.getByRole("button", { name: "创建主题", exact: true }).click();
    expect(readThemePreference()).toBe("aurora");
    expect(getThemeDefinition("aurora")).not.toBeNull();
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  });
  it("creates and activates a theme with a verbatim name in Chinese", async () => {
    using fixture = await setup();
    await fixture.open();
    await using screen = await render(fixture.view());
    await screen.getByRole("textbox", { name: "主题名称", exact: true }).fill("Aurora");
    await screen.getByRole("button", { name: "创建主题", exact: true }).click();
    expect(readThemePreference()).toBe("aurora");
    expect(getThemeDefinition("aurora")?.label).toBe("Aurora");
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  });
  it("merges a dark palette into an existing light theme and activates it", async () => {
    using fixture = await setup();
    storedTheme("light");
    await fixture.open();
    await using screen = await render(fixture.view());
    await screen.getByRole("textbox", { name: "主题名称", exact: true }).fill("Aurora");
    await screen.getByRole("button", { name: "添加深色调色板", exact: true }).click();
    expect(readThemePreference()).toBe("aurora");
    expect(getThemeModes(getThemeDefinition("aurora")!)).toEqual(["light", "dark"]);
  });
  it("keeps the editor open and rolls back a new theme when activation fails", async () => {
    using fixture = await setup();
    using toast = vi.spyOn(toastManager, "add").mockReturnValue("activation-failed");
    const write = Storage.prototype.setItem;
    using _storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (this === localStorage && key === themeKey && value === "aurora")
        throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    });
    using report = vi.spyOn(console, "error").mockImplementation(() => {});
    await fixture.open();
    await using screen = await render(fixture.view());
    await screen.getByRole("textbox", { name: "主题名称", exact: true }).fill("Aurora");
    await screen.getByRole("button", { name: "创建主题", exact: true }).click();
    await expect.element(screen.getByRole("dialog")).toBeVisible();
    expect(getThemeDefinition("aurora")).toBeNull();
    expect(readThemePreference()).toBe("system");
    expect(report).toHaveBeenCalledExactlyOnceWith(
      "Failed to write theme preference for t3code:theme.",
      expect.objectContaining({ operation: "write", storageKey: themeKey, theme: "aurora" }),
    );
    expect(toast).toHaveBeenCalledWith({
      data: { actionLayout: "stacked-end" },
      type: "error",
      title: "无法保存主题",
      description: "浏览器存储不可用，未保留更改。",
    });
  });
  it("refreshes an edited theme used by a mixed appearance without clearing that preference", async () => {
    using fixture = await setup();
    const theme = storedTheme();
    const mix = { light: T3_CHAT_THEME.id, dark: theme.id };
    localStorage.setItem(THEME_HALVES_STORAGE_KEY, JSON.stringify(mix));
    refreshTheme();
    await fixture.open(theme.id);
    await using screen = await render(fixture.view());
    await expect.element(screen.getByRole("dialog")).toBeVisible();
    const accent = screen.container.querySelector<HTMLInputElement>("#accent-hex")!;
    await screen
      .getByLabelText(accent.getAttribute("aria-label")!, { exact: true })
      .fill("#7241b8");
    await screen.getByRole("button", { name: "保存更改", exact: true }).click();
    expect(readThemeHalves()).toEqual(mix);
    expect(readThemePreference()).toBe("system");
    expect(document.documentElement.dataset.themeId).toBe(theme.id);
    expect(
      themeColorToHex(
        document.documentElement.style.getPropertyValue(getThemeColorVariable("accent")),
      ),
    ).toBe("#7241b8");
    expect(themeColorToHex(getThemeDefinition(theme.id)!.colors.accent)).toBe("#7241b8");
  });
  it("reports an inactive theme save in English without activating it", async () => {
    using fixture = await setup("en");
    const theme = storedTheme();
    expect(setTheme(T3_CHAT_THEME.id)).toBe(true);
    using toast = vi.spyOn(toastManager, "add").mockReturnValue("inactive");
    await fixture.open(theme.id);
    await using screen = await render(fixture.view());
    await expect.element(screen.getByRole("dialog")).toBeVisible();
    using paint = vi.spyOn(document.documentElement.style, "setProperty");
    await screen.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    // 关闭预览应只重新绘制一次当前主题，不激活刚编辑的配色。
    expect(
      paint.mock.calls.filter(([key]) => key === getThemeColorVariable("accent")),
    ).toHaveLength(1);
    expect(readThemePreference()).toBe(T3_CHAT_THEME.id);
    expect(document.documentElement.dataset.themeId).toBe(T3_CHAT_THEME.id);
    expect(toast).not.toHaveBeenCalled();
  });
});
