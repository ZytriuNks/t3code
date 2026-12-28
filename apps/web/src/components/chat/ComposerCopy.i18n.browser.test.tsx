import "../../../test/withoutLocalDiscovery";
import "~/index.css";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { render } from "../../../test/render";
import { useCommandPaletteMount, useCommandPaletteStore } from "../../commandPaletteStore";
import { I18nProvider } from "../../i18n/I18nProvider";
import { ComposerPrimaryActions } from "./ComposerPrimaryActions";
import { DraftHeroHeadline } from "./DraftHeroHeadline";

function Hero({ title }: { readonly title: string | null }) {
  useCommandPaletteMount();
  return (
    <I18nProvider>
      <DraftHeroHeadline draftId={null} activeProjectRef={null} activeProjectTitle={title} />
    </I18nProvider>
  );
}

it("switches the live hero language without losing the Add project action", async () => {
  await startAppLanguage("en");
  await using screen = await render(<Hero title={null} />, { locale: false });
  const heading = screen.getByRole("heading", { level: 1 });
  await expect.element(heading).toHaveTextContent("Add a project to start");
  const mounted = heading.element();
  await switchAppLanguage("zh-CN");
  await expect.element(heading).toHaveTextContent("添加项目以开始");
  expect(heading.element()).toBe(mounted);
  await screen.rerender(<Hero title="Demo" />);
  await expect.element(heading).toHaveAttribute("aria-label", "在 Demo 中构建什么？");
  const project = screen.getByRole("button", { name: "Demo", exact: true });
  await expect.element(project).toHaveTextContent("Demo");
  const palette = useCommandPaletteStore.getState();
  expect(palette.open).toBe(false);
  await project.click();
  expect(useCommandPaletteStore.getState()).toMatchObject({
    open: true,
    mode: "command",
    session: palette.session + 1,
  });
  expect(useCommandPaletteStore.getState().openIntent).toEqual({ kind: "add-project" });
  await switchAppLanguage("en");
  await expect.element(heading).toHaveAttribute("aria-label", "What should we build in Demo?");
});

it("switches send/queue/disconnected copy in the mounted action and keeps permission gating", async () => {
  await startAppLanguage("en");
  const submit = vi.fn();
  const props: ComponentProps<typeof ComposerPrimaryActions> = {
    compact: false,
    canOperateThread: true,
    pendingAction: null,
    isRunning: true,
    canInterrupt: true,
    followUpBehavior: "queue",
    isSendBusy: false,
    sendDisabledReason: null,
    isEnvironmentUnavailable: false,
    isPreparingWorktree: false,
    hasSendableContent: true,
    onSubmitMessage: submit,
    onPreviousPendingQuestion: vi.fn(),
    onInterrupt: vi.fn(),
  };
  const view = (overrides: Partial<typeof props> = {}) => (
    <I18nProvider>
      <ComposerPrimaryActions {...props} {...overrides} />
    </I18nProvider>
  );
  await using screen = await render(view(), { locale: false });
  const queue = screen.getByRole("button", { name: "Queue message", exact: true });
  await expect.element(queue).toHaveAttribute("aria-label", "Queue message");
  const button = queue.element();
  await switchAppLanguage("zh-CN");
  const translated = screen.getByRole("button", { name: "将消息加入队列", exact: true });
  await expect.element(translated).toHaveAttribute("aria-label", "将消息加入队列");
  expect(translated.element()).toBe(button);
  await translated.click();
  expect(submit).toHaveBeenCalledOnce();
  await screen.rerender(view({ isEnvironmentUnavailable: true }));
  const offline = screen.getByRole("button", { name: "环境已断开连接", exact: true });
  await expect.element(offline).toHaveAttribute("aria-label", "环境已断开连接");
  await expect.element(offline).toBeDisabled();
  await screen.rerender(view({ isRunning: false, canOperateThread: false }));
  await expect.element(screen.getByRole("button")).toBeDisabled();
  expect(submit).toHaveBeenCalledOnce();
});
