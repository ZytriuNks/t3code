import { describe, expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { SettingsBreadcrumb } from "./SettingsBreadcrumb";

describe("SettingsBreadcrumb", () => {
  it("renders the settings breadcrumb in Simplified Chinese", async () => {
    await using screen = await render(<SettingsBreadcrumb pathname="/settings/appearance" />, {
      locale: "zh",
    });
    const navigation = screen.getByRole("navigation", { name: "设置导航路径" });
    await expect.element(navigation.getByText("设置", { exact: true })).toBeVisible();
    await expect.element(navigation.getByText("外观", { exact: true })).toBeVisible();
  });

  it("keeps the existing English copy", async () => {
    await using screen = await render(<SettingsBreadcrumb pathname="/settings/appearance" />, {
      locale: "en",
    });
    const navigation = screen.getByRole("navigation", { name: "Settings breadcrumb" });
    await expect.element(navigation.getByText("Settings", { exact: true })).toBeVisible();
    await expect.element(navigation.getByText("Appearance", { exact: true })).toBeVisible();
  });
});
