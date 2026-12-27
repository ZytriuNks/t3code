import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { scopeProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { startAppLanguage, switchAppLanguage } from "../../test/appLocale";
import { act, render } from "../../test/render";
import { I18nProvider } from "../i18n/I18nProvider";
import { ensureLocalApi } from "../localApi";
import { environmentProjects } from "../state/projects";
import { BranchToolbar } from "./BranchToolbar";

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("project");

async function renderWorkspace(
  props: Partial<ComponentProps<typeof BranchToolbar>>,
  withLocale = false,
) {
  const project = scopeProject(environmentId, {
    id: projectId,
    title: "Project",
    workspaceRoot: "/tmp/project",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  });
  const ref = scopeProjectRef(environmentId, projectId);
  await using stack = new AsyncDisposableStack();
  const registry = AtomRegistry.make({
    initialValues: [Atom.initialValue(environmentProjects.projectAtom(ref), project)],
  });
  stack.defer(() => registry.dispose());
  const panel = (
    <RegistryContext value={registry}>
      <BranchToolbar
        layout="panel"
        panelSection="workspace"
        environmentId={environmentId}
        threadId={ThreadId.make("thread")}
        projectId={projectId}
        worktreePath={null}
        isServerThread={false}
        showGitControls
        envMode="local"
        envLocked={false}
        startFromOrigin={false}
        onStartFromOriginChange={vi.fn()}
        onEnvModeChange={vi.fn()}
        {...props}
      />
    </RegistryContext>
  );
  const screen = stack.use(
    withLocale
      ? await render(<I18nProvider>{panel}</I18nProvider>, { locale: false })
      : await render(panel),
  );
  const owned = stack.move();
  return { ...screen, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

it("switches the current combined workspace menu language and keeps workspace selection", async () => {
  await startAppLanguage("en");
  const onChange = vi.fn();
  try {
    await using screen = await renderWorkspace({ onEnvModeChange: onChange }, true);
    await screen.getByRole("button", { name: /^Run context:/ }).click();
    await expect.element(page.getByRole("menu")).toMatchTextContent("Workspace");
    await act(() => switchAppLanguage("zh-CN"));
    await expect.element(page.getByRole("menu")).toMatchTextContent("工作区");
    await page.getByRole("menuitemradio", { name: "新工作树" }).click();
    expect(onChange).toHaveBeenCalledWith("worktree");
  } finally {
    await switchAppLanguage("en");
  }
});

it("keeps machine choices usable when the combined row's workspace is locked", async () => {
  const onEnvironmentChange = vi.fn();
  await using screen = await renderWorkspace({
    machineRowHidden: true,
    worktreePath: "/tmp/worktree",
    isServerThread: true,
    onEnvironmentChange,
    availableEnvironments: ["local", "remote"].map((id) => ({
      environmentId: EnvironmentId.make(id),
      projectId,
      label: id,
      isPrimary: id === "local",
      machine: "server",
    })),
  });
  const trigger = screen.container.querySelector("button")!;
  expect(trigger.textContent).toBe("local");
  expect(screen.container.querySelectorAll("button")).toHaveLength(1);
  await act(() => {
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ctrlKey: true }));
  });
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await act(() => trigger.click());
  await expect
    .element(page.getByRole("menuitemradio", { name: "New worktree" }))
    .toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitemradio", { name: /remote/ }).click();
  expect(onEnvironmentChange).toHaveBeenCalledWith("remote");
});

it.each([
  ["local", null, "/tmp/project"],
  ["worktree", null, null],
  ["worktree", "/tmp/worktree", "/tmp/worktree"],
] as const)(
  "copies only an existing workspace path with mode %s and worktree %s",
  async (envMode, worktreePath, copiedPath) => {
    using menu = vi.spyOn(ensureLocalApi().contextMenu, "show").mockResolvedValue("copy-path");
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderWorkspace({ envMode, worktreePath });
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => {
      screen
        .getByRole("button", { name: /^Run context:/ })
        .element()
        .dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(copiedPath !== null);
    if (copiedPath === null) {
      expect(menu).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    } else {
      expect(menu).toHaveBeenCalledOnce();
      expect(write).toHaveBeenCalledExactlyOnceWith(copiedPath);
    }
  },
);
