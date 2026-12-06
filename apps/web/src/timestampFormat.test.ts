import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
  formatElapsedDurationLabel,
  formatExpiresInLabel,
  formatLegacySidebarTimeLabel,
  formatRelativeTime,
  formatRelativeTimeLabel,
  formatShortTimestamp,
  formatUpcomingTimestamp,
  getRelativeTimeState,
} from "./timestampFormat";

describe("formatLegacySidebarTimeLabel", () => {
  const now = Date.parse("2026-09-30T12:00:00.000Z");

  it.each([
    [-60_000, "1m"],
    [0, "1m"],
    [1, "1m"],
    [59_999, "1m"],
    [60_000, "1m"],
    [60_001, "2m"],
    [59 * 60_000, "59m"],
    [59 * 60_000 + 1, "1h"],
    [60 * 60_000, "1h"],
    [61 * 60_000, "1h"],
    [24 * 60 * 60_000, "1d"],
    [3 * 24 * 60 * 60_000, "3d"],
  ])("formats an age of %i ms as %s", (ageMs, expected) => {
    expect(formatLegacySidebarTimeLabel(new Date(now - ageMs).toISOString(), now)).toBe(expected);
  });

  it("leaves invalid timestamps blank", () => {
    expect(formatLegacySidebarTimeLabel("invalid", now)).toBe("");
  });
});

describe("formatShortTimestamp", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ["en-GB", "15:44"],
    ["en-US", "3:44 PM"],
  ])("honors %s and the explicit hour-cycle settings", async (locale, localTime) => {
    vi.stubGlobal("window", { desktopBridge: { getSystemLocale: () => locale } });
    vi.resetModules();
    const { formatShortTimestamp: format } = await import("./timestampFormat");
    const date = new Date(2026, 3, 7, 15, 44).toISOString();
    // ICU can separate the day period with a narrow no-break space.
    expect(format(date, "locale").replace(/[  ]/g, " ")).toBe(localTime);
    expect(format(date, "12-hour").replace(/[  ]/g, " ")).toMatch(/^3:44 [ap]m$/i);
    expect(format(date, "24-hour")).toBe("15:44");
  });
});

describe("formatChatTimestampTooltip", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it.each(["de-DE", "it-IT"])("keeps the English date label in a %s runtime", async (locale) => {
    const DateTimeFormat = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
      return new DateTimeFormat(locales ?? locale, options);
    });
    vi.resetModules();
    const { formatChatTimestampTooltip: format } = await import("./timestampFormat");
    const date = new Date(2026, 5, 4, 14, 4).toISOString();

    expect(format(date, "24-hour")).toBe("14:04, 4th June 2026");
  });
});

describe("formatExpiresInLabel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-07T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns Expired when the instant is in the past", () => {
    expect(formatExpiresInLabel("2026-04-07T11:59:00.000Z")).toBe("Expired");
  });

  it("uses sub-minute second count", () => {
    expect(formatExpiresInLabel("2026-04-07T12:00:45.000Z")).toBe("Expires in 45s");
  });

  it("uses minutes and seconds under one hour", () => {
    expect(formatExpiresInLabel("2026-04-07T12:04:12.000Z")).toBe("Expires in 4m 12s");
    expect(formatExpiresInLabel("2026-04-07T12:15:00.000Z")).toBe("Expires in 15m");
  });

  it("uses hours with minute and second remainder", () => {
    expect(formatExpiresInLabel("2026-04-07T14:02:03.000Z")).toBe("Expires in 2h 2m 3s");
    expect(formatExpiresInLabel("2026-04-07T18:00:00.000Z")).toBe("Expires in 6h");
  });
});

describe("formatDayAwareTimestamp", () => {
  // Instants are built with the local-time Date constructor so the
  // calendar-day boundaries hold in any test timezone or locale.
  const iso = (y: number, monthIndex: number, d: number, h: number, mi: number) =>
    new Date(y, monthIndex, d, h, mi).toISOString();
  const now = new Date(2026, 7, 14, 12, 0).getTime();
  const time = (isoDate: string) => formatShortTimestamp(isoDate, "12-hour");

  it("shows time only for today", () => {
    const messageAt = iso(2026, 7, 14, 9, 30);
    expect(formatDayAwareTimestamp(messageAt, "12-hour", now)).toBe(time(messageAt));
  });

  it("labels the previous calendar day as yesterday even when under 24h old", () => {
    const messageAt = iso(2026, 7, 13, 23, 30);
    const justPastMidnight = new Date(2026, 7, 14, 0, 30).getTime();
    expect(formatDayAwareTimestamp(messageAt, "12-hour", justPastMidnight)).toBe(
      `yesterday at ${time(messageAt)}`,
    );
  });

  it("prefixes older same-year messages with the numeric date", () => {
    const messageAt = iso(2026, 7, 12, 12, 34);
    const datePart = new Intl.DateTimeFormat(undefined, {
      month: "numeric",
      day: "numeric",
    }).format(new Date(messageAt));
    expect(formatDayAwareTimestamp(messageAt, "12-hour", now)).toBe(
      `${datePart} ${time(messageAt)}`,
    );
  });

  it("includes the year once the calendar year differs", () => {
    const messageAt = iso(2025, 11, 31, 18, 0);
    const datePart = new Intl.DateTimeFormat(undefined, {
      month: "numeric",
      day: "numeric",
      year: "numeric",
    }).format(new Date(messageAt));
    expect(formatDayAwareTimestamp(messageAt, "12-hour", now)).toBe(
      `${datePart} ${time(messageAt)}`,
    );
  });

  it("uses the host locale for both the numeric date and wall-clock time", async () => {
    vi.stubGlobal("window", {
      desktopBridge: { getSystemLocale: () => "en-GB" },
    });
    vi.resetModules();

    const { formatDayAwareTimestamp: formatWithHostLocale } = await import("./timestampFormat");
    const messageAt = iso(2026, 7, 12, 15, 44);

    expect(formatWithHostLocale(messageAt, "locale", now)).toBe("12/08 15:44");

    vi.unstubAllGlobals();
  });

  it("formats Simplified Chinese day and expiry labels", () => {
    const yesterday = new Date(2026, 7, 13, 23, 30).toISOString();
    const justPastMidnight = new Date(2026, 7, 14, 0, 30).getTime();

    expect(formatDayAwareTimestamp(yesterday, "24-hour", justPastMidnight, "zh-CN")).toBe(
      `昨天 ${formatShortTimestamp(yesterday, "24-hour", "zh-CN")}`,
    );
    const nowMs = new Date("2026-04-07T12:00:00.000Z").getTime();
    expect(formatElapsedDurationLabel("2026-04-07T11:45:00.000Z", nowMs, "zh-CN")).toBe("15 分钟");
    expect(formatExpiresInLabel("2026-04-07T12:04:12.000Z", nowMs, "zh-CN")).toBe(
      "4 分 12 秒后过期",
    );
  });

  it("returns an empty string for invalid input", () => {
    expect(formatDayAwareTimestamp("not-a-date", "12-hour", now)).toBe("");
  });
});

describe("formatUpcomingTimestamp", () => {
  const now = new Date(2026, 7, 14, 12, 0).getTime();

  it.each([
    [14, ""],
    [15, "tomorrow at "],
    [13, "yesterday at "],
  ])("keeps the reset day visible for day %i", (day, prefix) => {
    const resetAt = new Date(2026, 7, day, 14, 30).toISOString();
    expect(formatUpcomingTimestamp(resetAt, "12-hour", now)).toBe(
      `${prefix}${formatShortTimestamp(resetAt, "12-hour")}`,
    );
  });

  it("preserves the date of an older reset in the transcript", () => {
    const resetAt = new Date(2026, 7, 12, 14, 30).toISOString();
    expect(formatUpcomingTimestamp(resetAt, "12-hour", now)).toBe(
      formatDayAwareTimestamp(resetAt, "12-hour", now),
    );
  });
});

describe("invalid timestamp inputs", () => {
  it("returns an empty short timestamp instead of throwing", () => {
    expect(formatShortTimestamp("not-a-date", "12-hour")).toBe("");
  });

  it("returns an empty relative time label instead of a NaN label", () => {
    expect(formatRelativeTime("not-a-date")).toBeNull();
    expect(formatRelativeTimeLabel("not-a-date")).toBe("");
  });

  it("distinguishes missing and invalid relative time state", () => {
    expect(getRelativeTimeState(null)).toEqual({ status: "missing" });
    expect(getRelativeTimeState("not-a-date")).toEqual({ status: "invalid" });
  });

  it("returns an empty elapsed duration instead of a NaN label", () => {
    expect(formatElapsedDurationLabel("not-a-date")).toBe("");
  });

  it("returns an empty expires-in label instead of a NaN label", () => {
    expect(formatExpiresInLabel("not-a-date")).toBe("");
  });
});

describe("getRelativeTimeState", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-07T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns relative parts for valid timestamps", () => {
    expect(getRelativeTimeState("2026-04-07T11:45:00.000Z")).toEqual({
      status: "relative",
      label: "15m ago",
      value: "15m",
      suffix: "ago",
    });
  });
});

describe("formatElapsedDurationLabel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-07T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns just now when the instant is current or in the future", () => {
    expect(formatElapsedDurationLabel("2026-04-07T12:00:00.000Z")).toBe("just now");
    expect(formatElapsedDurationLabel("2026-04-07T12:01:00.000Z")).toBe("just now");
  });

  it("formats seconds, minutes, hours, and days", () => {
    expect(formatElapsedDurationLabel("2026-04-07T11:59:45.000Z")).toBe("15s");
    expect(formatElapsedDurationLabel("2026-04-07T11:45:00.000Z")).toBe("15m");
    expect(formatElapsedDurationLabel("2026-04-07T06:00:00.000Z")).toBe("6h");
    expect(formatElapsedDurationLabel("2026-04-03T12:00:00.000Z")).toBe("4d");
  });
});

// Node re-resolves the default zone when TZ is assigned, like a renderer after the OS zone changes.
function useTimeZone(timeZone: string): Disposable {
  const previous = process.env.TZ;
  process.env.TZ = timeZone;
  return {
    [Symbol.dispose]: () => {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    },
  };
}

it("localizes the day period while honoring the system clock and explicit 24-hour mode", async () => {
  using _zone = useTimeZone("UTC");
  vi.stubGlobal("window", { desktopBridge: { getSystemLocale: () => "en-US" } });
  vi.resetModules();
  try {
    const { formatShortTimestamp } = await import("./timestampFormat");
    const date = "2026-11-19T18:05:00.000Z";
    expect(formatShortTimestamp(date, "locale", "zh")).toBe("下午6:05");
    expect(formatShortTimestamp(date, "24-hour", "zh")).toBe("18:05");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });
});

describe("timestamps after the system time zone changes", () => {
  // Built fresh with an explicit zone, so expectations follow the host locale but not a stale zone.
  const timeIn = (iso: string, timeZone: string) =>
    new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone,
    }).format(new Date(iso));
  const dayIn = (iso: string, timeZone: string) =>
    new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric", timeZone }).format(
      new Date(iso),
    );

  it("renders the gutter label in the new zone", () => {
    const sameDay = "2026-11-07T04:45:43.877Z";
    const earlierInWeek = "2026-11-04T20:00:00.000Z";
    const now = Date.parse(sameDay);
    using _zone = useTimeZone("America/New_York");
    expect([
      formatDayAwareTimestamp(sameDay, "12-hour", now),
      formatDayAwareTimestamp(earlierInWeek, "12-hour", now),
    ]).toEqual([
      timeIn(sameDay, "America/New_York"),
      `${dayIn(earlierInWeek, "America/New_York")} ${timeIn(earlierInWeek, "America/New_York")}`,
    ]);

    process.env.TZ = "Asia/Bangkok";
    expect([
      formatDayAwareTimestamp(sameDay, "12-hour", now),
      formatDayAwareTimestamp(earlierInWeek, "12-hour", now),
    ]).toEqual([
      timeIn(sameDay, "Asia/Bangkok"),
      `${dayIn(earlierInWeek, "Asia/Bangkok")} ${timeIn(earlierInWeek, "Asia/Bangkok")}`,
    ]);
  });

  it("renders the tooltip in the new zone", () => {
    const monthEnd = "2026-10-31T20:00:00.000Z";
    using _zone = useTimeZone("America/New_York");
    expect(formatChatTimestampTooltip(monthEnd, "12-hour")).toBe(
      `${timeIn(monthEnd, "America/New_York")}, 31st October 2026`,
    );

    process.env.TZ = "Asia/Bangkok";
    expect(formatChatTimestampTooltip(monthEnd, "12-hour")).toBe(
      `${timeIn(monthEnd, "Asia/Bangkok")}, 1st November 2026`,
    );
  });
});

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });
});
