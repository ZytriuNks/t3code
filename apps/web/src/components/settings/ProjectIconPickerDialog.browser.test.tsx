import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ProjectIconPickerDialog } from "./ProjectIconPickerDialog";

describe("ProjectIconPickerDialog", () => {
  it("shows icons first and selects them for an automatic project", async () => {
    await using _screen = await render(
      <ProjectIconPickerDialog
        current={null}
        projectName="Test"
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
      />,
      { locale: "zh" },
    );
    const dialog = page.getByRole("dialog", { name: "选择项目图标" });
    const icons = dialog.getByRole("button", { name: "图标", exact: true });
    const emoji = dialog.getByRole("button", { name: "表情", exact: true });
    await expect.element(icons).toHaveAttribute("aria-pressed", "true");
    await expect.element(emoji).toHaveAttribute("aria-pressed", "false");
    expect(
      icons.element().compareDocumentPosition(emoji.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect.element(dialog.getByRole("group", { name: "图标颜色" })).toBeVisible();
    await emoji.click();
    await expect.element(emoji).toHaveAttribute("aria-pressed", "true");
    await expect.element(dialog.getByRole("group", { name: "图标颜色" })).not.toBeInTheDocument();
  });
});
