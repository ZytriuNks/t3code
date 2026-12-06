import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isIndependentThread } from "@t3tools/client-runtime/state/thread-visibility";
import type { EnvironmentId, SidebarProjectGroupingMode } from "@t3tools/contracts";

import { m, type MessageResolver } from "../../i18n/messages";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

export {
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

/**
 * A subagent's activity belongs to its root thread; it must not reorder independent
 * projects in the mobile list. Kept here so the shared sort keeps upstream's behavior.
 */
export function sortHomeProjectScopes(input: {
  readonly scopes: ReadonlyArray<HomeProjectScopes.HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectSortOrder: HomeProjectScopes.HomeProjectSortOrder;
}): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.sortHomeProjectScopes({
    ...input,
    threads: input.threads.filter(isIndependentThread),
  });
}

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.buildHomeProjectScopes(input, resolve);
}
