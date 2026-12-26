import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ThreadId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { fakeTimers, render } from "../../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";
import { useClientSettings } from "../../hooks/useSettings";

const state = vi.hoisted(() => ({
  tasks: [] as ScheduledTask[],
}));

vi.mock("../../hooks/useSettings", { spy: true });
vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: () => true,
}));
vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      scheduledTasksLive: () => null,
      setScheduledTaskEnabled: "toggle",
      runScheduledTaskNow: { permissionAtom: () => null },
    },
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../state/query", async (original) => ({
  ...(await original<typeof import("../../state/query")>()),
  useEnvironmentQuery: () => ({ data: { tasks: state.tasks }, error: null }),
}));
import { ThreadAutomationsPanel } from "./ThreadAutomationsPanel";

const environmentId = EnvironmentId.make("remote");
const threadId = ThreadId.make("thread");

describe("thread automation schedule localization", () => {
  it("updates schedule, next-run and paused copy without remounting", async () => {
    const translations = await getTranslationsSnapshot("zh");
    vi.mocked(useClientSettings).mockImplementation(((
      select: (settings: typeof DEFAULT_CLIENT_SETTINGS) => unknown,
    ) =>
      select({
        ...DEFAULT_CLIENT_SETTINGS,
        timestampFormat: "24-hour",
      })) as typeof useClientSettings);
    using _clock = fakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    state.tasks = [
      {
        id: ScheduledTaskId.make("interval"),
        threadId,
        title: "Inbox sweep",
        enabled: true,
        schedule: { type: "interval", everyMs: 15 * 60_000 },
        nextRunAt: "2026-01-01T00:10:00.000Z",
        lastRunStatus: "never",
      } as ScheduledTask,
      {
        id: ScheduledTaskId.make("weekday"),
        threadId,
        title: "Standup notes",
        enabled: false,
        schedule: {
          type: "fixed_time",
          timeOfDay: "09:00",
          weekdays: [1, 2, 3, 4, 5],
        } as ScheduledTask["schedule"],
        nextRunAt: null,
        lastRunStatus: "never",
      } as ScheduledTask,
    ];
    const panel = (locale: "en" | "zh") => (
      <GTProvider locale={locale} translations={translations}>
        <ThreadAutomationsPanel environmentId={environmentId} threadId={threadId} />
      </GTProvider>
    );
    await using screen = await render(panel("en"));
    await expect
      .element(screen.getByText("Every 15 min · next in 10m", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText(/^Weekdays at 0?9:00 · paused$/)).toBeVisible();
    await screen.rerender(panel("zh"));
    await expect
      .element(screen.getByText("每 15 分钟 · 下次 10 分钟后", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText(/^工作日 0?9:00 · 已暂停$/)).toBeVisible();
  });
});
