import { AuthProvidersManageScope, type AuthSessionState } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { vi } from "vite-plus/test";

import { appAtomRegistry } from "../src/rpc/atomRegistry";
import { serverEnvironment } from "../src/state/server";
import { environmentSession } from "../src/state/session";

export function providerSettingsFixture(environmentId: EnvironmentId, canManage = true) {
  const resources = new DisposableStack();
  const grant = (allowed: boolean) =>
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      scopes: allowed ? [AuthProvidersManageScope] : [],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "t3_session",
      },
    });
  const session = Atom.make(grant(canManage)).pipe(Atom.keepAlive);
  const denied = Atom.make(grant(false));
  const providers = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(Atom.keepAlive);
  resources.use(
    vi
      .spyOn(environmentSession, "sessionStateAtom")
      .mockImplementation((id) => (id === environmentId ? session : denied)),
  );
  resources.use(vi.spyOn(serverEnvironment, "providersValueAtom").mockReturnValue(providers));
  // Both provider mutations and general settings patches use the same command at the RPC boundary.
  const save = resources.use(
    vi
      .spyOn(serverEnvironment.mutateProviderInstance, "run")
      .mockReturnValue(Effect.succeed(DEFAULT_SERVER_SETTINGS)),
  );
  return {
    providers,
    save,
    revoke: () => appAtomRegistry.set(session, grant(false)),
    [Symbol.dispose]: () => resources.dispose(),
  };
}
