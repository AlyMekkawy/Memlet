import { expect, test, vi } from "vitest";
import { localDay, monthName, monthOf, monthWeeks, playDay, shiftMonth } from "./dates";

test("DATE-01 the calendar puts dates on their own day in any time zone", () => {
  for (const tz of ["America/Los_Angeles", "UTC", "Pacific/Kiritimati"]) {
    vi.stubEnv("TZ", tz);
    expect(monthOf("2026-12-01")).toBe("2026-12");
    const weeks = monthWeeks("2026-12");
    expect(weeks[0]).toEqual([
      null,
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(weeks[weeks.length - 1]).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", null, null, null]);
    expect(monthName("2026-12")).toBe("December 2026");
  }
  vi.unstubAllEnvs();
  expect(monthWeeks("0026-12")[0].indexOf("0026-12-01")).toBe(1);
  expect(monthWeeks("2028-02").flat().filter(Boolean)).toHaveLength(29);
});

test("SESS-02 months step across years", () => {
  expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  expect(shiftMonth("2026-01", -1)).toBe("2025-12");
});

test("ENTRY-13 the dates of 2,000 entries are written at once, and an impossible one never fails", () => {
  const times = [1, 2, 3].map(() => {
    const start = performance.now();
    for (let n = 0; n < 2000; n++) localDay(new Date(Date.UTC(2020, 0, n)).toISOString());
    return performance.now() - start;
  });
  expect(Math.min(...times)).toBeLessThan(100);
  expect(localDay("someday")).toBe("Invalid Date");
});

test("DATE-01 a list shows the same dates after the time zone changes while Memlet is open", () => {
  const look = { day: "numeric", month: "short", year: "numeric" } as const;
  for (const tz of ["America/Los_Angeles", "UTC", "Pacific/Kiritimati"]) {
    vi.stubEnv("TZ", tz);
    expect(playDay("2026-12-01")).toBe(new Date("2026-12-01T00:00").toLocaleDateString(undefined, look));
    expect(playDay("0026-12-01")).toBe(new Date("0026-12-01T00:00").toLocaleDateString(undefined, look));
    const edited = "2026-12-01T11:00:00.000Z";
    expect(localDay(edited)).toBe(new Date(edited).toLocaleDateString(undefined, look));
  }
  vi.unstubAllEnvs();
});
