import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import SideThreadPane from "./SideThreadPane";

const environmentId = EnvironmentId.make("environment");
const parentThreadId = ThreadId.make("parent-thread");
const threadId = ThreadId.make("archived-subagent");
const parentRef = { environmentId, threadId: parentThreadId };

const state = vi.hoisted(() => ({
  detail: null as unknown,
}));

vi.mock("../ChatView", () => ({
  default: ({ threadId }: { readonly threadId: string }) => (
    <div data-testid="side-thread-chat">{threadId}</div>
  ),
}));
vi.mock("../ThreadRouteView", () => ({ useOpenThreadFamily: () => {} }));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: () => null,
  useQuietThreadProjection: () => null,
}));
vi.mock("../../state/shell", () => ({ useEnvironmentShellStatus: () => "live" }));
vi.mock("../../state/threads", () => ({
  useEnvironmentThread: () => state.detail,
  threadEnvironment: { delete: { label: "delete" } },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { confirmThreadDelete: boolean }) => unknown) =>
    select({ confirmThreadDelete: false }),
}));
vi.mock("../../rightPanelStore", () => ({
  hostRightPanel: () => () => {},
  rightPanelHostRef: () => null,
  useRightPanelStore: { getState: () => ({ closeSurface: vi.fn() }) },
}));
vi.mock("../../closedViewStore", () => ({
  useClosedViewStore: { getState: () => ({ forget: vi.fn() }) },
}));
vi.mock("../../composerDraftStore", () => ({
  useComposerDraftStore: {
    getState: () => ({ addThreadContexts: vi.fn(), clearDraftThread: vi.fn() }),
  },
}));
vi.mock("../../lib/composerDraftUploads", () => ({ releaseComposerDraftUploads: vi.fn() }));
vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn() } }));

it("reads an archived subagent left out of the thread shell from its own detail", async () => {
  const projection = makeThreadProjectionFixture();
  state.detail = {
    data: Option.some({
      ...projection,
      thread: {
        ...projection.thread,
        id: threadId,
        title: "Archived worker",
        archivedAt: DateTime.makeUnsafe("2026-01-02T00:00:00Z"),
      },
    }),
    status: "live",
    error: Option.none(),
    history: { messages: [], runs: [] },
    sequence: 1,
  };
  await using screen = await render(
    <SideThreadPane
      parentRef={parentRef}
      surface={{ id: `thread:${threadId}`, kind: "thread", threadId }}
      parentPanel={{
        hostRef: parentRef,
        openToolDiff: vi.fn(),
        runShellCommand: vi.fn(),
      }}
      onClose={() => {}}
    />,
  );

  await expect.element(screen.getByTestId("side-thread-chat")).toHaveTextContent(threadId);
  expect(screen.container.textContent).not.toContain("no longer available");
});
