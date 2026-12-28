import { AuthOrchestrationOperateScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { act, render } from "../../test/render";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "../state/session";
import { attachmentEnvironment } from "../state/attachments";
import { environmentThreadShells } from "../state/threads";
import { SidebarProvider } from "./ui/sidebar";
import { toastManager } from "./ui/toast";
import { LegacySidebarDraftRow } from "./LegacySidebarDraftRow";

const environmentId = EnvironmentId.make("local");
const draftId = DraftId.make("draft-to-close");
const upload = { environmentId, input: { attachmentId: "pending-draft-file" } };

async function setup(isActive: boolean) {
  await using stack = new AsyncDisposableStack();
  const thread = makeThreadFixture({ environmentId });
  const shells = appAtomRegistry.ensureNode(environmentThreadShells.threadShellsAtom);
  const previous = shells.value();
  const restore = appAtomRegistry.mount(environmentThreadShells.threadShellsAtom);
  stack.defer(() => {
    shells.setInitialValue(previous);
    restore();
  });
  const session = Atom.make(
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      scopes: [AuthOrchestrationOperateScope],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "t3_session",
      },
    }),
  );
  stack.use(vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session));
  const remove = stack.use(
    vi.spyOn(attachmentEnvironment.remove, "run").mockReturnValue(Effect.void),
  );
  const toast = stack.use(vi.spyOn(toastManager, "add").mockReturnValue("draft-close"));
  const store = useComposerDraftStore.getState();
  stack.defer(() => store.clearDraftThread(draftId));
  store.setProjectDraftThreadId(
    scopeProjectRef(environmentId, ProjectId.make("project")),
    draftId,
    { threadId: ThreadId.make("draft-thread") },
  );
  store.setPrompt(draftId, "Unsent text");
  store.addFiles(draftId, [
    {
      type: "file",
      id: "draft-file",
      name: "draft.txt",
      mimeType: "text/plain",
      sizeBytes: 1,
      file: null,
      uploadedAttachmentId: upload.input.attachmentId,
      uploadEnvironmentId: environmentId,
    },
  ]);
  const screen = stack.use(
    await render(
      <SidebarProvider>
        <ul>
          <LegacySidebarDraftRow draftId={draftId} isActive={isActive} />
        </ul>
      </SidebarProvider>,
    ),
  );
  const navigate = stack.use(vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined));
  const close = async () => {
    shells.setInitialValue([thread]);
    await screen.getByRole("button", { name: "Close draft" }).click();
  };
  const owned = stack.move();
  return {
    close,
    navigate,
    toast,
    remove,
    thread,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

describe("legacy draft close action", () => {
  it("discards an inactive draft and releases uploads without changing the current conversation", async () => {
    await using fixture = await setup(false);
    await fixture.close();
    expect(useComposerDraftStore.getState().getDraftSession(draftId)).toBeNull();
    expect(useComposerDraftStore.getState().getComposerDraft(draftId)).toBeNull();
    expect(fixture.remove).toHaveBeenCalledExactlyOnceWith(appAtomRegistry, upload);
    expect(fixture.navigate).not.toHaveBeenCalled();
  });

  it("leaves the active draft intact until navigation to an existing thread succeeds", async () => {
    await using fixture = await setup(true);
    const navigation = Promise.withResolvers<void>();
    fixture.navigate.mockReturnValue(navigation.promise);
    await fixture.close();
    expect(fixture.navigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: fixture.thread.id },
        replace: true,
      }),
    );
    expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt).toBe("Unsent text");
    expect(fixture.remove).not.toHaveBeenCalled();
    await act(() => navigation.resolve());
    expect(useComposerDraftStore.getState().getDraftSession(draftId)).toBeNull();
    expect(fixture.remove).toHaveBeenCalledExactlyOnceWith(appAtomRegistry, upload);
  });

  it("preserves content and attachments when navigation fails", async () => {
    await using fixture = await setup(true);
    fixture.navigate.mockRejectedValue(new Error("Navigation failed"));
    await fixture.close();
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    expect(draft?.prompt).toBe("Unsent text");
    expect(draft?.files[0]?.uploadedAttachmentId).toBe(upload.input.attachmentId);
    expect(fixture.remove).not.toHaveBeenCalled();
    expect(fixture.toast).toHaveBeenCalledWith({ type: "error", title: "Could not close draft" });
  });
});
