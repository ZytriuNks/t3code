import { expect, it } from "vite-plus/test";
import { act, render } from "../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../test/appLocale";
import { useCommandPaletteSettingsItems } from "../components/CommandPaletteSettingsItems";
import { I18nProvider, useI18n } from "./I18nProvider";

function Probe() {
  const { language, t } = useI18n();
  const item = useCommandPaletteSettingsItems(true)[0];
  return (
    <>
      <span>{`${language}:${t("settings.language.title")}`}</span>
      <span>{item?.description}</span>
    </>
  );
}

it("updates translated copy and the document language with the client preference", async () => {
  await startAppLanguage("zh-CN");
  await using screen = await render(
    <I18nProvider>
      <Probe />
    </I18nProvider>,
    { locale: false },
  );
  await expect.element(screen.getByText("zh-CN:语言")).toBeVisible();
  expect(document.documentElement.lang).toBe("zh");
  expect(screen.container.textContent).toMatch(/设置 · \S+/u);

  await act(() => switchAppLanguage("en"));
  await expect.element(screen.getByText("en:Language")).toBeVisible();
  expect(document.documentElement.lang).toBe("en");
  expect(screen.container.textContent).toMatch(/Settings · \S+/u);
});
