import { describe, expect, it } from "vitest";
import { DEFAULT_POMODORO as C, nextPhase, phaseMinutes, sanitiseConfig, type PomodoroPhase } from "../src/core/pomodoro";

describe("pomodoro", () => {
  it("runs work, short break, ... and a long break after the 4th block", () => {
    let s: { phase: PomodoroPhase; done: number } = { phase: "work", done: 0 };
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      seen.push(s.phase);
      s = nextPhase(C, s.phase, s.done);
    }
    expect(seen).toEqual(["work", "short", "work", "short", "work", "short", "work", "long"]);
    expect(s).toEqual({ phase: "work", done: 4 });
  });
  it("gives lengths per phase", () => {
    expect([phaseMinutes(C, "work"), phaseMinutes(C, "short"), phaseMinutes(C, "long")]).toEqual([25, 5, 15]);
  });
  it("repairs stored config", () => {
    expect(sanitiseConfig(null)).toEqual(C);
    expect(sanitiseConfig({ workMin: 50, shortMin: -1, every: 3.4 })).toEqual({ ...C, workMin: 50, every: 3 });
  });
});
