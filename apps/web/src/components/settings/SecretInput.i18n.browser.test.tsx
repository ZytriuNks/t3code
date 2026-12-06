import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";

import { I18nProvider } from "../../i18n/I18nProvider";
import { SecretInput } from "./SecretInput";

it("describes a stored secret in the current language", async () => {
  await startAppLanguage("en");
  const ui = () => (
    <I18nProvider>
      <SecretInput configured value="" />
    </I18nProvider>
  );
  await using screen = await render(ui(), { locale: false });
  await expect
    .element(screen.getByPlaceholder("Stored secret, enter a new value to replace"))
    .toBeVisible();

  await switchAppLanguage("zh-CN");
  await expect.element(screen.getByPlaceholder("已保存凭据，输入新值可替换")).toBeVisible();
});
