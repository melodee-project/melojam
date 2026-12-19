import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatDate,
  formatDuration,
  formatLongDuration,
  formatNumber,
  formatRelativeTime,
  formatReleaseTitle,
  greeting,
  initials,
  pluralize,
  yearLabel,
} from "./format";

describe("format helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("formats track durations", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(61_000)).toBe("1:01");
    expect(formatDuration(3_661_000)).toBe("1:01:01");
    expect(formatDuration(-1)).toBe("—");
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(null)).toBe("—");
  });

  it("formats long durations", () => {
    expect(formatLongDuration(59_000)).toBe("1 min");
    expect(formatLongDuration(3_600_000)).toBe("1 hr");
    expect(formatLongDuration(5_400_000)).toBe("1 hr 30 min");
    expect(formatLongDuration(undefined)).toBe("0 min");
  });

  it("formats numbers, dates and relative times", () => {
    expect(formatNumber(1234)).toBe(new Intl.NumberFormat().format(1234));
    const date = new Date("2026-01-02T12:00:00Z");
    expect(formatDate(date.getTime())).toBe(
      new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date),
    );

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-10T12:00:00Z"));
    expect(formatRelativeTime(Date.now() - 20_000)).toBe("just now");
    expect(formatRelativeTime(Date.now() - 120_000)).toBe("2 min ago");
    expect(formatRelativeTime(Date.now() - 3 * 3_600_000)).toBe("3 hr ago");
    expect(formatRelativeTime(Date.now() - 2 * 86_400_000)).toBe("2 d ago");
  });

  it("builds initials, greetings, plurals and years", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("  ")).toBe("");
    expect(pluralize(1, "song")).toBe("1 song");
    expect(pluralize(0, "song")).toBe("0 songs");
    expect(pluralize(2, "person", "people")).toBe("2 people");
    expect(yearLabel(1999)).toBe("1999");
    expect(yearLabel(null)).toBe("Year unknown");
    expect(formatReleaseTitle("Rumours", 1977)).toBe("Rumours · 1977");
    expect(formatReleaseTitle("Rumours", null)).toBe("Rumours");
    expect(formatReleaseTitle(null, 1977)).toBe("");
    expect(greeting(new Date(2026, 0, 1, 8))).toBe("Good morning");
    expect(greeting(new Date(2026, 0, 1, 14))).toBe("Good afternoon");
    expect(greeting(new Date(2026, 0, 1, 20))).toBe("Good evening");
    expect(greeting(new Date(2026, 0, 1, 3))).toBe("Still up?");
  });
});
