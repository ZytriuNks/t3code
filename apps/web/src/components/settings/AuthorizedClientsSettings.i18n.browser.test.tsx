import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render } from "../../../test/render";
import "~/index.css";
import { I18nProvider } from "../../i18n/I18nProvider";
import { PairingLinkListRow } from "./AuthorizedClientsSettings";

function setup() {
  const endpoints: AdvertisedEndpoint[] = [
    {
      id: "fixture-lan",
      label: "Fixture LAN",
      provider: { id: "core", label: "Core", kind: "core", isAddon: false },
      reachability: "lan",
      status: "available",
      httpBaseUrl: "http://192.0.2.1:3773",
      wsBaseUrl: "ws://192.0.2.1:3773/ws",
      compatibility: { hostedHttpsApp: "mixed-content-blocked", desktopApp: "compatible" },
      source: "server",
    },
  ];
  const props = {
    endpointUrl: null,
    endpoints,
    defaultEndpointKey: null,
    servedByEnvironment: false,
    environmentId: EnvironmentId.make("local"),
    credential: "fixture-code",
    defaultShareOpen: false,
    pairingLink: {
      id: "fixture-link",
      subject: "fixture-subject",
      scopes: ["orchestration:read"] as const,
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
    },
    revokingPairingLinkId: null,
    onRevoke: vi.fn(),
    canRevoke: true,
  };
  return {
    props,
    view: () => (
      <I18nProvider>
        <PairingLinkListRow {...props} />
      </I18nProvider>
    ),
  };
}

describe("authorized client copy", () => {
  it("updates the memoized pairing row and an open share panel when the language changes", async () => {
    const { view } = setup();
    await startAppLanguage("en");
    await using screen = await render(view(), { locale: false });
    await expect.element(screen.getByRole("heading", { name: "Pairing link" })).toBeVisible();
    await screen.getByRole("button", { name: "Share", exact: true }).click();
    await expect
      .element(screen.getByRole("button", { name: "Copy link", exact: true }))
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByRole("heading", { name: "配对链接" })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "撤销授权", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "复制链接", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "仅复制配对码", exact: true }))
      .toBeVisible();
  });

  it("translates the manual reveal fallback and revocation state", async () => {
    const { props, view } = setup();
    using _secure = vi.spyOn(window, "isSecureContext", "get").mockReturnValue(false);
    await startAppLanguage("en");
    await using screen = await render(view(), { locale: false });
    await screen.getByRole("button", { name: "Show link", exact: true }).click();
    await switchAppLanguage("zh-CN");
    await expect
      .element(page.getByRole("dialog").getByRole("heading", { name: /配对链接/ }))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "完成", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "完成", exact: true }).click();
    await screen.rerender(
      <I18nProvider>
        <PairingLinkListRow {...props} revokingPairingLinkId="fixture-link" />
      </I18nProvider>,
    );
    await expect
      .element(screen.getByRole("button", { name: "正在撤销授权…", exact: true }))
      .toBeDisabled();
  });
});
