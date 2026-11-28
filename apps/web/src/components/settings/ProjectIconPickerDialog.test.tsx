import { getTranslationsSnapshot, GTProvider, initializeGT } from "gt-react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../ui/button", () => ({
  Button: ({ children }: { readonly children?: ReactNode }) => <button>{children}</button>,
}));

vi.mock("../ui/dialog", () => {
  const Container = ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Container,
    DialogDescription: Container,
    DialogFooter: Container,
    DialogHeader: Container,
    DialogPanel: Container,
    DialogPopup: Container,
    DialogTitle: Container,
  };
});

vi.mock("../ui/input", () => ({ Input: () => <input /> }));
vi.mock("../ui/scroll-area", () => ({
  ScrollArea: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../ui/toggle-group", () => ({
  Toggle: ({ children, value }: { readonly children?: ReactNode; readonly value: string }) => (
    <button data-value={value}>{children}</button>
  ),
  ToggleGroup: ({
    children,
    value,
  }: {
    readonly children?: ReactNode;
    readonly value: readonly string[];
  }) => <div data-current={value.join(",")}>{children}</div>,
}));

import { ProjectIconPickerDialog } from "./ProjectIconPickerDialog";
import chinese from "../../i18n/translations/zh.json";

describe("ProjectIconPickerDialog", () => {
  it("shows icons first and selects them for an automatic project", async () => {
    initializeGT({
      defaultLocale: "en",
      locales: ["en", "zh"],
      loadTranslations: async (locale) => (locale === "zh" ? chinese : {}),
    });
    const translations = await getTranslationsSnapshot("zh");
    const markup = renderToStaticMarkup(
      <GTProvider locale="zh" translations={translations}>
        <ProjectIconPickerDialog
          current={null}
          projectName="Test"
          open
          onOpenChange={() => {}}
          onSelect={() => {}}
        />
      </GTProvider>,
    );

    expect(markup).toContain('data-current="lucide"');
    expect(markup).toContain(">图标<");
    expect(markup).toContain(">表情<");
    expect(markup.indexOf(">图标<")).toBeLessThan(markup.indexOf(">表情<"));
    expect(markup).toContain('aria-label="图标颜色"');
    expect(markup).toContain("选择项目图标");
  });
});
