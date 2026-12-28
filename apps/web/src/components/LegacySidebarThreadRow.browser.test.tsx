import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { ENVIRONMENT_ID as environmentId, makeServerConfig } from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { settingsEnvironment } from "../../test/settingsEnvironment";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { makeThreadFixture } from "../test-fixtures";
import { SidebarThreadRow } from "./LegacySidebar";
import { SidebarProvider } from "./ui/sidebar";

const projectId = ProjectId.make("project");
const threadId = ThreadId.make("pinned-thread");
const threadRef = scopeThreadRef(environmentId, threadId);

function makeProps(thread: ReturnType<typeof makeThreadFixture>) {
  return {
    pinThread: async () => AsyncResult.success({ sequence: 1 }),
    confirmAndUnpinThread: vi.fn().mockResolvedValue(AsyncResult.success(undefined)),
    thread,
    orderedProjectThreadKeys: [scopedThreadKey(threadRef)],
    isActive: false,
    openPullRequestsInRightPanel: false,
    jumpLabel: null,
    appSettingsConfirmThreadArchive: false,
    renamingThreadKey: null,
    renamingTitle: "",
    setRenamingTitle: vi.fn(),
    startThreadRename: vi.fn(),
    renamingInputRef: { current: null },
    renamingCommittedRef: { current: false },
    confirmingArchiveThreadKey: null,
    setConfirmingArchiveThreadKey: vi.fn(),
    confirmArchiveButtonRefs: { current: new Map() },
    handleThreadClick: vi.fn(),
    navigateToThread: vi.fn(),
    handleMultiSelectContextMenu: vi.fn(),
    handleThreadContextMenu: vi.fn(),
    clearSelection: vi.fn(),
    commitRename: vi.fn(),
    cancelRename: vi.fn(),
    attemptArchiveThread: vi.fn(),
    openPrLink: vi.fn(),
    onFileDropThreads: vi.fn(),
  };
}

describe("legacy sidebar pinned thread row", () => {
  it("shows the pin action only at the trailing end, never as a leading pin icon", async () => {
    using fixture = settingsEnvironment();
    using cleanup = new DisposableStack();
    // 置顶能力由命令侧同步读取，权限则由当前视图的会话订阅提供。
    const configs = appAtomRegistry.ensureNode(environmentServerConfigsAtom);
    const previous = configs.value();
    cleanup.defer(appAtomRegistry.mount(environmentServerConfigsAtom));
    cleanup.defer(() => configs.setInitialValue(previous));
    const config = makeServerConfig([]);
    configs.setInitialValue(
      new Map([
        [
          environmentId,
          {
            ...config,
            environment: {
              ...config.environment,
              capabilities: { ...config.environment.capabilities, threadPinning: true },
            },
          },
        ],
      ]),
    );
    const thread = makeThreadFixture({
      environmentId,
      projectId,
      id: threadId,
      title: "Pinned Thread",
      pinnedAt: "2026-01-01T00:00:00.000Z",
    });
    const props = makeProps(thread);
    await using screen = await render(
      <RegistryContext value={fixture.registry}>
        <SidebarProvider>
          <ul>
            <SidebarThreadRow {...props} />
          </ul>
        </SidebarProvider>
      </RegistryContext>,
    );
    expect(screen.container.querySelectorAll('[aria-label="Pinned"]')).toHaveLength(0);
    const pin = screen.getByRole("button", { name: "Unpin thread: Pinned Thread", exact: true });
    await expect.element(pin).toHaveAttribute("aria-pressed", "true");
    const title = screen.getByTestId(`thread-title-${threadId}`).element();
    expect(
      title.compareDocumentPosition(pin.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await pin.click();
    expect(props.confirmAndUnpinThread).toHaveBeenCalledExactlyOnceWith(threadRef);
    expect(props.handleThreadClick).not.toHaveBeenCalled();
  });
});
