// Study streak and the 16-week activity grid. Pure: days are local YYYY-MM-DD strings.
import { addDays } from "./cards";

/** A day counts as studied with at least this much study time (or any card review). */
const ACTIVE_MS = 60_000;

export interface HeatCell {
  day: string;
  minutes: number;
  reviewed: boolean;
  /** 0 = nothing, 1-4 = calm shades. */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface StreakSummary {
  current: number;
  longest: number;
  /** Columns of 7 (Monday first); null for days after today. */
  weeks: (HeatCell | null)[][];
}

export const weekdayMon0 = (day: string): number => {
  const [y, m, d] = day.split("-").map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
};

const levelOf = (minutes: number, active: boolean): HeatCell["level"] =>
  !active ? 0 : minutes < 15 ? 1 : minutes < 30 ? 2 : minutes < 60 ? 3 : 4;

/** "12 Mar: 45 dk" style text for a cell, also used as tap tooltip. */
export function cellText(c: HeatCell): string {
  const parts = [];
  if (c.minutes > 0) parts.push(`${c.minutes} dk çalışma`);
  if (c.reviewed) parts.push("kart tekrarı");
  return `${c.day}: ${parts.join(", ") || "etkinlik yok"}`;
}

export function summariseStreak(studyMs: ReadonlyMap<string, number>, reviewDays: Iterable<string>, today: string, weeks = 16): StreakSummary {
  const reviewed = new Set(reviewDays);
  const isActive = (d: string) => (studyMs.get(d) ?? 0) >= ACTIVE_MS || reviewed.has(d);

  let current = 0;
  let d = isActive(today) ? today : addDays(today, -1);
  while (isActive(d)) {
    current++;
    d = addDays(d, -1);
  }

  const all = [...new Set([...studyMs.keys(), ...reviewed])].filter(isActive).sort();
  let longest = 0;
  let run = 0;
  let prev = "";
  for (const day of all) {
    run = prev && addDays(prev, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = day;
  }

  const start = addDays(today, -weekdayMon0(today) - (weeks - 1) * 7);
  const grid: (HeatCell | null)[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: (HeatCell | null)[] = [];
    for (let i = 0; i < 7; i++) {
      const day = addDays(start, w * 7 + i);
      if (day > today) {
        col.push(null);
        continue;
      }
      const minutes = Math.floor((studyMs.get(day) ?? 0) / 60_000);
      col.push({ day, minutes, reviewed: reviewed.has(day), level: levelOf(minutes, isActive(day)) });
    }
    grid.push(col);
  }
  return { current, longest, weeks: grid };
}
