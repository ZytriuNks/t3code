import { RegistryProvider } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { environmentCatalog } from "../../connection/catalog";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { describe, expect, it } from "vite-plus/test";
import { SettingsScopeProvider } from "./SettingsScopeContext";

import { SourceControlSettingsPanel } from "./SourceControlSettings";
import { I18nProvider } from "../../i18n/I18nProvider";

function panel() {
  return (
    <RegistryProvider
      initialValues={[
        Atom.initialValue(
          environmentCatalog.catalogAtom,
          AsyncResult.success({ isReady: true, entries: new Map() }),
          { skipInitialRun: true },
        ),
      ]}
    >
      <I18nProvider>
        <SettingsScopeProvider search={{}} onChange={() => {}}>
          <SourceControlSettingsPanel />
        </SettingsScopeProvider>
      </I18nProvider>
    </RegistryProvider>
  );
}

describe("SourceControlSettings localization", () => {
  it("renders the server environment empty state in Simplified Chinese", async () => {
    await startAppLanguage("zh-CN");
    await using screen = await render(panel(), { locale: false });
    await expect.element(screen.getByText("服务器环境", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("连接一个环境以查看其版本控制工具和托管集成。"))
      .toBeVisible();
  });

  it("follows language changes without remounting the settings page", async () => {
    await startAppLanguage("zh-CN");
    await using screen = await render(panel(), { locale: false });
    await switchAppLanguage("en");
    await expect.element(screen.getByText("Server environment", { exact: true })).toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Connect an environment to inspect its version control tools and hosting integrations.",
        ),
      )
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByText("服务器环境", { exact: true })).toBeVisible();
  });
});
