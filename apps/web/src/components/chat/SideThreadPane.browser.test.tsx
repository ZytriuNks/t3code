import { RegistryContext } from "@effect/atom-react";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells, environmentThreadStateAtom } from "../../state/threads";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import SideThreadPane from "./SideThreadPane";

it("reads an archived subagent left out of the thread shell from its own detail", async () => {
  const environmentId = EnvironmentId.make("environment");
  const parentRef = { environmentId, threadId: ThreadId.make("parent-thread") };
  const threadId = ThreadId.make("archived-subagent");
  const projection = makeThreadProjectionFixture();
  const detail = {
    ...projection,
    thread: {
      ...projection.thread,
      id: threadId,
      title: "Archived worker",
      lineage: {
        rootThreadId: parentRef.threadId,
        parentThreadId: parentRef.threadId,
        relationshipToParent: "subagent" as const,
      },
      archivedAt: DateTime.makeUnsafe("2026-01-02T00:00:00Z"),
    },
  };
  using resources = new DisposableStack();
  const registry = resources.adopt(
    AtomRegistry.make({
      initialValues: [
        Atom.initialValue(environmentShell.statusAtom(environmentId), "live", {
          skipInitialRun: true,
        }),
        Atom.initialValue(
          environmentThreadShells.threadShellAtom({ environmentId, threadId }),
          null,
          { skipInitialRun: true },
        ),
        Atom.initialValue(
          environmentThreadStateAtom(environmentId, threadId),
          AsyncResult.success({
            ...EMPTY_ENVIRONMENT_THREAD_STATE,
            status: "live" as const,
            sequence: 1,
            data: Option.some(detail),
          }),
          { skipInitialRun: true },
        ),
      ],
    }),
    (registry) => registry.dispose(),
  );
  await using screen = await render(
    <RegistryContext value={registry}>
      <SideThreadPane
        parentRef={parentRef}
        surface={{ id: `thread:${threadId}`, kind: "thread", threadId }}
        parentPanel={{ hostRef: parentRef, openToolDiff: vi.fn(), runShellCommand: vi.fn() }}
        onClose={() => {}}
      />
    </RegistryContext>,
  );
  const pane = screen.getByTestId("side-thread-pane");
  await expect.element(pane).toHaveAttribute("data-side-chat-pane", threadId);
  await expect.element(pane.getByRole("heading", { name: "Archived worker" })).toBeVisible();
  expect(screen.container.querySelector("[data-chat-column]")).not.toBeNull();
  expect(screen.container.textContent).not.toContain("no longer available");
});
