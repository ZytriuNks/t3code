import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../test/render";

const settingsState = vi.hoisted(() => ({
  language: "zh-CN",
  changed: () => {},
}));
vi.mock("../hooks/useSettings", () => ({
  getClientSettings: () => settingsState,
  subscribeClientSettings: (listener: () => void) => {
    settingsState.changed = listener;
  },
  useClientSettings: <T,>(selector: (settings: typeof settingsState) => T) =>
    selector(settingsState),
  updateClientSettings: vi.fn(),
}));

import { I18nProvider, useI18n } from "./I18nProvider";
import { startI18n, whenLocaleReady } from "./runtime";

function Probe() {
  const { language, t } = useI18n();
  return <span>{`${language}:${t("settings.language.title")}`}</span>;
}

it("updates translated copy and the document language with the client preference", async () => {
  settingsState.language = "zh-CN";
  startI18n();
  await whenLocaleReady();
  await using screen = await render(
    <I18nProvider>
      <Probe />
    </I18nProvider>,
    { locale: false },
  );
  await expect.element(screen.getByText("zh-CN:语言")).toBeVisible();
  expect(document.documentElement.lang).toBe("zh");

  await act(async () => {
    settingsState.language = "en";
    settingsState.changed();
    await whenLocaleReady();
  });
  await expect.element(screen.getByText("en:Language")).toBeVisible();
  expect(document.documentElement.lang).toBe("en");
});
