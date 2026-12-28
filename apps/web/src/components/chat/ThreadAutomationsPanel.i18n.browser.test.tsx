import { RegistryContext } from "@effect/atom-react";
import { ProjectId, ThreadId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { render } from "../../../test/render";
import { startAppLanguage, switchAppLanguage } from "../../../test/appLocale";
import { ENVIRONMENT_ID } from "../../../test/fakeEnvironment";
import { settingsEnvironment } from "../../../test/settingsEnvironment";
import { describe, expect, it, vi } from "vite-plus/test";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { I18nProvider } from "../../i18n/I18nProvider";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { serverEnvironment } from "../../state/server";
import { ThreadAutomationsPanel } from "./ThreadAutomationsPanel";

const threadId = ThreadId.make("thread");

describe("thread automation schedule localization", () => {
  it("updates schedule, next-run and paused copy without remounting", async () => {
    await startAppLanguage("en");
    using cleanup = new DisposableStack();
    const settings = getClientSettings();
    cleanup.defer(() => __setClientSettingsForTests(settings));
    __setClientSettingsForTests({ ...settings, timestampFormat: "24-hour" });
    using _clock = vi.spyOn(minuteTick, "getSnapshot").mockReturnValue("2026-01-01T00:00");
    const interval: ScheduledTask = {
      id: ScheduledTaskId.make("interval"),
      threadId,
      title: "Inbox sweep",
      prompt: "Check inbox",
      enabled: true,
      schedule: { type: "interval", everyMs: 15 * 60_000 },
      nextRunAt: "2026-01-01T00:10:00.000Z",
      projectId: ProjectId.make("project"),
      sendMode: "queue",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      runCount: 0,
    };
    const tasks: ScheduledTask[] = [
      interval,
      {
        ...interval,
        id: ScheduledTaskId.make("weekday"),
        title: "Standup notes",
        enabled: false,
        schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
        nextRunAt: null,
      },
    ];
    using fixture = settingsEnvironment({
      initialValues: [
        Atom.initialValue(
          serverEnvironment.scheduledTasksLive({ environmentId: ENVIRONMENT_ID, input: {} }),
          AsyncResult.success({ tasks }),
          { skipInitialRun: true },
        ),
      ],
    });
    await using screen = await render(
      <RegistryContext value={fixture.registry}>
        <I18nProvider>
          <ThreadAutomationsPanel environmentId={ENVIRONMENT_ID} threadId={threadId} />
        </I18nProvider>
      </RegistryContext>,
      { locale: false },
    );
    await expect
      .element(screen.getByText("Every 15 min · next in 10m", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText(/^Weekdays at 0?9:00 · paused$/)).toBeVisible();
    await switchAppLanguage("zh-CN");
    await expect
      .element(screen.getByText("每 15 分钟 · 下次 10 分钟后", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText(/^工作日 0?9:00 · 已暂停$/)).toBeVisible();
  });
});
