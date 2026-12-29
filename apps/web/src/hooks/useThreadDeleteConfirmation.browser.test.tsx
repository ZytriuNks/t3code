import "../../test/withoutLocalDiscovery";
import "../index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useLayoutEffect } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { startAppLanguage } from "../../test/appLocale";
import { render } from "../../test/render";
import { makeServerConfig } from "../../test/serverConfig";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { I18nProvider } from "../i18n/I18nProvider";
import { ensureLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { environmentThreadShells } from "../state/threads";
import { makeThreadFixture } from "../test-fixtures";
import { __setClientSettingsForTests, getClientSettings } from "./useSettings";
import { useThreadDeleteConfirmation } from "./useThreadDeleteConfirmation";

const target = (environment: string): ScopedThreadRef => ({
  environmentId: EnvironmentId.make(environment),
  threadId: ThreadId.make("same-id"),
});
const current = target("new");
const other = target("other");
const legacy = target("old");

async function setup(cascade?: boolean, language = "en", enabled = true) {
  await using stack = new AsyncDisposableStack();
  await startAppLanguage(language);
  const settings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(settings));
  __setClientSettingsForTests({ ...settings, confirmThreadDelete: enabled });

  let confirm!: ReturnType<typeof useThreadDeleteConfirmation>;
  function Probe() {
    const request = useThreadDeleteConfirmation();
    useLayoutEffect(() => {
      confirm = request;
    });
    return <ConfirmDialogHost />;
  }
  stack.use(
    await render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
      { locale: false },
    ),
  );

  // 命令提交时从应用 registry 同步核对能力和标题，不依赖组件渲染时的快照。
  const configs = appAtomRegistry.ensureNode(environmentServerConfigsAtom);
  const previous = configs.value();
  stack.defer(appAtomRegistry.mount(environmentServerConfigsAtom));
  stack.defer(() => configs.setInitialValue(previous));
  const config = makeServerConfig([]);
  configs.setInitialValue(
    new Map(
      [current, other].map(({ environmentId }) => [
        environmentId,
        {
          ...config,
          environment: {
            ...config.environment,
            environmentId,
            capabilities: {
              ...config.environment.capabilities,
              ...(cascade === undefined ? {} : { threadLifecycleCascade: cascade }),
            },
          },
        },
      ]),
    ),
  );
  const shellAtom = environmentThreadShells.threadShellAtom(current);
  const shell = appAtomRegistry.ensureNode(shellAtom);
  const previousShell = shell.value();
  stack.defer(appAtomRegistry.mount(shellAtom));
  stack.defer(() => shell.setInitialValue(previousShell));
  shell.setInitialValue(
    makeThreadFixture({
      environmentId: current.environmentId,
      id: current.threadId,
      title: "Root or fork",
    }),
  );

  async function answer(targets: readonly ScopedThreadRef[], accept = true) {
    const result = confirm(targets);
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toBeVisible();
    const message = dialog.element().textContent!;
    await dialog
      .getByRole("button", { name: accept ? /^(Confirm|确认|Bestätigen)$/ : "Cancel" })
      .click();
    expect(await result).toMatchObject({ _tag: "Success", value: accept });
    await expect.element(dialog).not.toBeInTheDocument();
    return message;
  }
  const owned = stack.move();
  return { confirm, answer, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

it.each([true, false, undefined])(
  "confirms single and bulk targets with cascade capability %s",
  async (supportsCascade) => {
    await using fixture = await setup(supportsCascade);
    const single = await fixture.answer([current]);
    const bulk = await fixture.answer([current, other]);
    expect(single).toContain('Delete thread "Root or fork"?');
    expect(single).toContain("Delete this thread from T3?");
    expect(bulk).toContain("Delete 2 threads?");
    expect(bulk).toContain("Delete these threads from T3?");
    for (const message of [single, bulk]) {
      expect(message).not.toMatch(/permanently clears|transcript|terminal/i);
      expect(message.includes("if the server confirms cascading deletion")).toBe(
        supportsCascade === true,
      );
    }
  },
);

it("does not advertise cascade for mixed environments sharing a thread ID", async () => {
  await using fixture = await setup(true);
  const message = await fixture.answer([current, legacy]);
  expect(message).toContain("Delete 2 threads?");
  expect(message).not.toMatch(/subagent|cascading deletion/i);
});

it("returns cancellation and dialog errors to callers", async () => {
  await using fixture = await setup();
  await fixture.answer([legacy], false);
  using _reject = vi
    .spyOn(ensureLocalApi().dialogs, "confirm")
    .mockRejectedValueOnce(new Error("Dialog unavailable"));
  expect(await fixture.confirm([legacy])).toMatchObject({ _tag: "Failure" });
});

it("respects disabled confirmations and rejects an empty selection", async () => {
  await using fixture = await setup(undefined, "en", false);
  using dialog = vi.spyOn(ensureLocalApi().dialogs, "confirm");
  expect(await fixture.confirm([legacy])).toMatchObject({ _tag: "Success", value: true });
  expect(await fixture.confirm([])).toMatchObject({ _tag: "Success", value: false });
  expect(dialog).not.toHaveBeenCalled();
});

it("localizes the warning and mentions subagents only for supported targets", async () => {
  await using fixture = await setup(true, "de");
  const single = await fixture.answer([current]);
  const mixed = await fixture.answer([current, legacy]);
  expect(single).toContain("Thread „Root or fork“ löschen?");
  expect(single).toContain("Subagenten");
  expect(mixed).toContain("2 Threads löschen?");
  expect(mixed).not.toContain("Subagenten");
  for (const message of [single, mixed]) {
    expect(message).toContain("Dies kann nicht rückgängig gemacht werden.");
  }
});

it("localizes single and bulk confirmations", async () => {
  await using fixture = await setup(true, "zh-CN");
  const single = await fixture.answer([current]);
  const bulk = await fixture.answer([current, current]);
  expect(single).toContain("从 T3 删除此线程？若服务端确认级联删除");
  expect(bulk).toContain("删除 2 个线程？");
  expect(bulk).toContain("从 T3 删除这些线程？");
});
