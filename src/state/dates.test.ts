import { expect, test, vi } from "vitest";
import { monthName, monthOf, monthWeeks, shiftMonth } from "./dates";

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
