import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { Atom } from "effect/reactivity";
import "~/index.css";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render } from "../../../test/render";
import { serverEnvironment } from "../../state/server";

// The access view resolves through the environment catalog, so the primary environment has to be
// listed there rather than only behind usePrimaryEnvironment.
const primaryEnvironment = {
  environmentId: "primary",
  label: "Laptop",
  displayUrl: null,
  relayManaged: false,
  entry: { target: { _tag: "PrimaryConnectionTarget" }, enabled: true },
  connection: { phase: "connected" },
  serverConfig: null,
};

vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  useEnvironments: () => ({ environments: [primaryEnvironment] }),
  useEnvironment: () => primaryEnvironment,
  usePrimaryEnvironment: () => primaryEnvironment,
  usePrimaryEnvironmentId: () => "primary",
  useRelayEnvironmentDiscovery: () => ({ environments: new Map() }),
}));
vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
  // The access page reads each environment's own session, not the primary one's.
  useEnvironmentSessionState: () => ({
    data: {
      authenticated: true,
      permissions: [
        "access:read",
        "orchestration:read",
        "settings:write",
        "providers:manage",
        "filesystem:read",
        "filesystem:write",
      ],
      auth: { policy: "remote-reachable" },
    },
    hasError: false,
    isPending: false,
  }),
}));
vi.mock("../../state/query", async (original) => ({
  ...(await original<typeof import("../../state/query")>()),
  useEnvironmentQuery: (atom: unknown) => ({
    data: atom ? { type: "snapshot", payload: { pairingLinks: [], clientSessions: [] } } : null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("../ServerUpdateAction", () => ({
  OutdatedServerUpdateAction: () => null,
  ServerUpdateAction: () => null,
  ServerUpdateProgress: () => null,
  ServerUpdatesAction: () => null,
}));
vi.mock("../clerk/RemoveT3ConnectEnvironmentDialog", () => ({
  RemoveT3ConnectEnvironmentDialog: () => null,
}));
vi.mock("../cloud/CloudEnvironmentConnectList", () => ({
  CloudEnvironmentConnectRows: () => null,
}));
vi.mock("./LoadBalancingSettings", () => ({ LoadBalancingSettings: () => null }));
vi.mock("./PullRequestRoutingSettings", () => ({ PullRequestRoutingSettings: () => null }));
vi.mock("./LocalEnvironmentSetting", () => ({ LocalEnvironmentSetting: () => null }));
vi.mock("./SessionPermissions", () => ({ SessionPermissions: () => null }));
import { I18nProvider } from "../../i18n/I18nProvider";
import { ConnectionsSettings } from "./ConnectionsSettings";

// The page is split into two views; the test covers both.
const connectionsPages = (
  <I18nProvider>
    <ConnectionsSettings view="access" />
    <ConnectionsSettings view="environments" />
  </I18nProvider>
);

describe("Connections settings language switching", () => {
  it("updates the connection page and open pairing dialog when the language changes", async () => {
    using _updates = vi
      .spyOn(serverEnvironment, "updateStateAtom")
      .mockReturnValue(Atom.make({ status: "idle" }));
    await startAppLanguage("en");
    await using screen = await render(connectionsPages, { locale: false });
    await expect.element(screen.getByText("Version", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "Environments", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Add environment", exact: true }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Authorized clients 0 clients", exact: true }).click();
    await expect
      .element(screen.getByText("No pairing links or client sessions.", { exact: true }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Create link", exact: true }).click();
    await expect
      .element(page.getByRole("heading", { name: "Create pairing link", exact: true }))
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect
      .element(page.getByRole("heading", { name: "创建配对链接", exact: true }))
      .toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "客户端名称（可选）" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "只读", exact: true })).toBeVisible();
    for (const permission of ["查看环境", "更改环境设置", "管理提供方", "读取文件", "写入文件"]) {
      await expect.element(page.getByText(permission, { exact: true })).toBeVisible();
    }
    await userEvent.keyboard("{Escape}");
    for (const text of ["版本", "网络访问"]) {
      await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
    }
    await expect.element(screen.getByRole("heading", { name: "环境", exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "添加环境", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "已授权的客户端 0 个客户端", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByText("没有配对链接或客户端连接。", { exact: true }))
      .toBeVisible();
    expect(screen.container.textContent).not.toContain("Authorized clients");
  });
});
