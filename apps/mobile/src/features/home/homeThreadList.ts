import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import { isIndependentThread } from "@t3tools/client-runtime/state/thread-visibility";

export {
  buildHomeProjectScopes,
  findHomeProjectScope,
  homeProjectDisplayNamesByKey,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

export function sortHomeProjectScopes(
  input: Parameters<typeof HomeProjectScopes.sortHomeProjectScopes>[0],
) {
  return HomeProjectScopes.sortHomeProjectScopes({
    ...input,
    threads: input.threads.filter(isIndependentThread),
  });
}
