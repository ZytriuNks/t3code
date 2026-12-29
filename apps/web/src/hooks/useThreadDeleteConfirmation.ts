import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { threadDeleteWarning } from "@t3tools/client-runtime/state/thread-lifecycle-result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, part, plural, useMessages } from "gt-react";

import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";
import { useClientSettings } from "./useSettings";

export function useThreadDeleteConfirmation() {
  const m = useMessages();
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);

  return (targets: ReadonlyArray<ScopedThreadRef>, knownTitle?: string) => {
    if (targets.length === 0) return Promise.resolve(AsyncResult.success(false));
    const api = readLocalApi();
    if (!confirmThreadDelete || !api) return Promise.resolve(AsyncResult.success(true));

    return settlePromise(() => {
      const configs = appAtomRegistry.get(environmentServerConfigsAtom);
      const count = targets.length;
      const single = count === 1 ? targets[0]! : null;
      const heading = single
        ? m(
            msg`Delete thread "${{ title: readThreadShell(single)?.title ?? knownTitle ?? m(msg("Untitled thread")) }}"?`,
          )
        : m(
            msg`${plural(
              { count },
              { one: part`Delete ${{ count }} thread?`, other: part`Delete ${{ count }} threads?` },
            )}`,
          );
      return api.dialogs.confirm([heading, threadDeleteWarning(m, targets, configs)].join("\n"), {
        variant: "destructive",
      });
    });
  };
}
