import { describe, expect, it } from "vitest";
import { summariseStreak } from "../src/core/study/streak";

const MIN = 60_000;
// 2026-12-04 is a Friday.
const today = "2026-12-04";

describe("summariseStreak", () => {
  it("counts consecutive days up to today", () => {
    const s = summariseStreak(new Map([["2026-12-04", 5 * MIN], ["2026-12-03", MIN]]), ["2026-12-02"], today);
    expect(s.current).toBe(3);
    expect(s.longest).toBe(3);
  });
  it("keeps the streak alive when only yesterday is done, breaks it after a gap", () => {
    expect(summariseStreak(new Map([["2026-12-03", 10 * MIN]]), [], today).current).toBe(1);
    expect(summariseStreak(new Map([["2026-12-02", 10 * MIN]]), [], today).current).toBe(0);
  });
  it("ignores under a minute of study, but a review counts", () => {
    expect(summariseStreak(new Map([["2026-12-04", 30_000]]), [], today).current).toBe(0);
    expect(summariseStreak(new Map(), ["2026-12-04"], today).current).toBe(1);
  });
  it("finds the longest streak in history", () => {
    const m = new Map([["2026-01-01", MIN], ["2026-01-02", MIN], ["2026-01-03", MIN], ["2026-01-05", MIN]]);
    expect(summariseStreak(m, [], today).longest).toBe(3);
  });
  it("builds 16 Monday-first columns ending with today's week", () => {
    const s = summariseStreak(new Map([["2026-12-04", 45 * MIN]]), [], today);
    expect(s.weeks).toHaveLength(16);
    const last = s.weeks[15];
    expect(last[0]?.day).toBe("2026-11-30"); // Monday
    expect(last[4]).toMatchObject({ day: "2026-12-04", minutes: 45, level: 3 });
    expect(last[5]).toBeNull();
    expect(s.weeks[0][0]?.day).toBe("2026-08-17");
  });
});
