// Pomodoro phases: work blocks with short breaks, a long break after every Nth block. Pure.

export type PomodoroPhase = "work" | "short" | "long";

export interface PomodoroConfig {
  workMin: number;
  shortMin: number;
  longMin: number;
  /** A long break follows every Nth work block. */
  every: number;
}

export const DEFAULT_POMODORO: PomodoroConfig = { workMin: 25, shortMin: 5, longMin: 15, every: 4 };

export const PHASE_LABEL: Record<PomodoroPhase, string> = { work: "Çalışma", short: "Kısa mola", long: "Uzun mola" };

export const phaseMinutes = (c: PomodoroConfig, p: PomodoroPhase): number =>
  p === "work" ? c.workMin : p === "short" ? c.shortMin : c.longMin;

/** `done` counts finished work blocks. Returns the phase that follows `phase` and the new count. */
export function nextPhase(c: PomodoroConfig, phase: PomodoroPhase, done: number): { phase: PomodoroPhase; done: number } {
  if (phase !== "work") return { phase: "work", done };
  const d = done + 1;
  return { phase: d % c.every === 0 ? "long" : "short", done: d };
}

/** Accepts anything stored: bad or missing fields fall back to the defaults, lengths are kept in range. */
export function sanitiseConfig(raw: unknown): PomodoroConfig {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, def: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : def;
  const d = DEFAULT_POMODORO;
  return {
    workMin: num(o.workMin, d.workMin, 0.05, 180),
    shortMin: num(o.shortMin, d.shortMin, 0.05, 60),
    longMin: num(o.longMin, d.longMin, 0.05, 120),
    every: Math.round(num(o.every, d.every, 2, 12)),
  };
}
