import "./withoutLocalDiscovery";
import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import {
  AuthStandardClientScopes,
  type AuthSessionState,
  type AuthAccessStreamEvent,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { environmentCatalog } from "../src/connection/catalog";
import { authEnvironment } from "../src/state/auth";
import { environmentProjects } from "../src/state/projects";
import { environmentSession } from "../src/state/session";
import { ENVIRONMENT_ID as environmentId, makeServerConfig } from "./serverConfig";

// 给实际设置页提供一台已连接且有标准客户端权限的环境，不向服务器订阅。
export function settingsEnvironment(
  options: {
    readonly target?: PrimaryConnectionTarget | BearerConnectionTarget;
    readonly initialValues?: ReadonlyArray<ReturnType<typeof Atom.initialValue>>;
    readonly offline?: boolean;
    readonly serverConfig?: ReturnType<typeof makeServerConfig>;
  } = {},
) {
  const serverConfig = options.serverConfig ?? makeServerConfig([]);
  const entry: ConnectionCatalogEntry = {
    target:
      options.target ??
      new PrimaryConnectionTarget({
        environmentId,
        label: "Laptop",
        httpBaseUrl: window.location.origin,
        wsBaseUrl: window.location.origin.replace(/^http/, "ws"),
      }),
    profile: Option.none(),
    enabled: true,
  };
  const entries = new Map([[environmentId, entry]]);
  const offlineId = EnvironmentId.make("offline-env");
  if (options.offline)
    entries.set(offlineId, {
      ...entry,
      target: new BearerConnectionTarget({
        environmentId: offlineId,
        connectionId: "offline",
        label: "Offline environment",
      }),
    });
  const initial = { skipInitialRun: true } as const;
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        environmentCatalog.catalogAtom,
        AsyncResult.success({
          isReady: true,
          entries,
        }),
        initial,
      ),
      Atom.initialValue(
        environmentCatalog.stateAtom(environmentId),
        AsyncResult.success({
          ...AVAILABLE_CONNECTION_STATE,
          desired: true,
          phase: "connected" as const,
        }),
        initial,
      ),
      ...(options.offline
        ? [
            Atom.initialValue(
              environmentCatalog.stateAtom(offlineId),
              AsyncResult.success({
                ...AVAILABLE_CONNECTION_STATE,
                desired: true,
                phase: "offline" as const,
              }),
              initial,
            ),
          ]
        : []),
      ...(options.initialValues ?? []),
      Atom.initialValue(environmentProjects.projectsAtom, [], initial),
      Atom.initialValue(
        environmentSession.initialConfigAtom(environmentId),
        AsyncResult.success(Option.some(serverConfig)),
        initial,
      ),
      Atom.initialValue(
        environmentSession.sessionStateAtom(environmentId),
        AsyncResult.success<AuthSessionState>({
          authenticated: true,
          scopes: AuthStandardClientScopes,
          auth: serverConfig.auth,
        }),
        initial,
      ),
      Atom.initialValue(
        authEnvironment.accessChanges({ environmentId, input: null }),
        AsyncResult.success<AuthAccessStreamEvent>({
          version: 1,
          type: "snapshot",
          revision: 1,
          payload: { pairingLinks: [], clientSessions: [] },
        }),
        initial,
      ),
    ],
  });
  // 菜单和编辑框打开后才会读取部分查询，保持其初值直到用例释放。
  for (const [atom] of options.initialValues ?? []) registry.mount(atom);
  return { registry, [Symbol.dispose]: () => registry.dispose() };
}
