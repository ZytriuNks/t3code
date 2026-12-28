import { RegistryContext } from "@effect/atom-react";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import * as Option from "effect/Option";
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { render } from "../../../test/render";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { I18nProvider } from "../../i18n/I18nProvider";
import { ENVIRONMENT_ID as environmentId } from "../../../test/fakeEnvironment";
import { environmentSession } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { ScheduledTasksSettings } from "./ScheduledTasksSettings";
import "~/index.css";

const task: ScheduledTask = {
  id: ScheduledTaskId.make("fixture-webhook"),
  title: "Fixture webhook",
  prompt: "Handle {{body}}",
  schedule: { type: "webhook", signature: null },
  sendMode: "queue",
  enabled: true,
  projectId: ProjectId.make("fixture-project"),
  threadId: null,
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-10-25T01:00:00.000Z",
  updatedAt: "2026-10-25T01:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

async function setup(selection: ScheduledTask | "pending" = task) {
  await startAppLanguage("en");
  await using stack = new AsyncDisposableStack();
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Laptop",
    httpBaseUrl: "http://127.0.0.1:12345",
    wsBaseUrl: "ws://127.0.0.1:12345",
  });
  const initial = { skipInitialRun: true } as const;
  if (selection === "pending") {
    // Initial 不是已完成的快照；用未返回结果的订阅，避免实际发起连接。
    stack.use(
      vi
        .spyOn(serverEnvironment, "scheduledTasksLive")
        .mockReturnValue(Atom.make(AsyncResult.initial())),
    );
  }
  const { registry } = stack.use(
    settingsEnvironment({
      target,
      offline: selection === "pending",
      initialValues:
        selection === "pending"
          ? []
          : [
              Atom.initialValue(
                serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
                AsyncResult.success({ tasks: [selection] }),
                initial,
              ),
              Atom.initialValue(
                environmentSession.preparedConnectionAtom(environmentId),
                AsyncResult.success(
                  Option.some({
                    environmentId,
                    label: target.label,
                    httpBaseUrl: target.httpBaseUrl,
                    socketUrl: target.wsBaseUrl,
                    httpAuthorization: null,
                    target,
                  }),
                ),
                initial,
              ),
              Atom.initialValue(
                serverEnvironment.scheduledTaskWebhookDeliveries({
                  environmentId,
                  input: { id: selection.id, acceptAnyOutcome: true },
                }),
                AsyncResult.success({ deliveries: [] }),
                initial,
              ),
            ],
    }),
  );
  stack.use(vi.spyOn(minuteTick, "getSnapshot").mockReturnValue("2026-10-25T02:00"));
  const screen = stack.use(
    await render(
      <RegistryContext value={registry}>
        <I18nProvider>
          <SettingsScopeProvider search={{}} onChange={() => {}}>
            <ScheduledTasksSettings />
          </SettingsScopeProvider>
        </I18nProvider>
      </RegistryContext>,
      { locale: false },
    ),
  );
  const owned = stack.move();
  return { ...screen, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

describe("scheduled webhook localization", () => {
  it("switches pending and disconnected environment summaries together", async () => {
    await using screen = await setup("pending");
    await expect
      .element(screen.getByText("Not connected: Offline environment (Offline)"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("status", { name: "Loading scheduled tasks…" }))
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByText("未连接：Offline environment (离线)")).toBeVisible();
    await expect.element(screen.getByRole("status", { name: "正在加载定时任务…" })).toBeVisible();
  });

  it("switches the endpoint reachability note inside an open webhook editor", async () => {
    await using screen = await setup({
      ...task,
      webhook: { url: null, path: "/fixture-hook", hasSecret: false },
    });
    await screen.getByRole("button", { name: /Fixture webhook/ }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("textbox", { name: "Webhook URL", exact: true }))
      .toHaveValue("http://127.0.0.1:12345/fixture-hook");
    await expect
      .element(
        dialog.getByText(
          "Only this computer can call this address. Link T3 Connect for a public URL.",
        ),
      )
      .toBeVisible();
    const urlField = dialog.getByRole("textbox", { name: "Webhook URL", exact: true }).element();
    await switchAppLanguage("zh-CN");
    expect(dialog.getByRole("textbox", { name: "webhook URL", exact: true }).element()).toBe(
      urlField,
    );
    await expect
      .element(dialog.getByRole("textbox", { name: "webhook URL", exact: true }))
      .toHaveValue("http://127.0.0.1:12345/fixture-hook");
    await expect
      .element(dialog.getByText("只有本机可以访问此地址。关联 T3 Connect 可获取公网 URL。"))
      .toBeVisible();
  });

  it("localizes selected weekdays, past run times and run outcomes when switching languages", async () => {
    await using screen = await setup({
      ...task,
      schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [0, 3] },
      nextRunAt: "2026-10-25T01:55:00.000Z",
      lastRunStatus: "succeeded",
    });
    await expect.element(screen.getByText("Sun, Wed at 9:00 · Next run 5m ago")).toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect.element(screen.getByText("周日, 周三 的 9:00 · 下次运行 5 分钟前")).toBeVisible();
    await expect.element(screen.getByText("成功", { exact: true })).toBeVisible();
  });

  it("switches the task status, open deliveries dialog and its empty state together", async () => {
    await using screen = await setup();
    await expect.element(screen.getByText("On webhook · Listening", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: /Fixture webhook/ }).click();
    await page.getByRole("menuitem", { name: "Deliveries", exact: true }).click();
    await expect
      .element(page.getByRole("heading", { name: "Deliveries · Fixture webhook" }))
      .toBeVisible();
    await switchAppLanguage("zh-CN");
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("heading", { name: "投递记录 · Fixture webhook" }))
      .toBeVisible();
    await expect.element(dialog.getByText("暂无请求。", { exact: true })).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "刷新", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "完成", exact: true }).click();
    await expect
      .element(screen.getByText("收到 webhook 时 · 正在监听", { exact: true }))
      .toBeVisible();
  });
});
