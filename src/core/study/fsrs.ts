// FSRS-5 spaced repetition (as in Anki 23.10+), after open-spaced-repetition's "The Algorithm".
// Pure math: no dates, no I/O. Elapsed days in, stability/difficulty/interval out.

/** 1 Tekrar (again), 2 Zor (hard), 3 İyi (good), 4 Kolay (easy). */
export type Rating = 1 | 2 | 3 | 4;
export const RATINGS: readonly Rating[] = [1, 2, 3, 4];

/** FSRS-5 default weights w0..w18. */
export const W: readonly number[] = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];
export const DECAY = -0.5;
export const FACTOR = 19 / 81; // 0.9 ** (1 / DECAY) - 1, so R(S, S) = 0.9
export const DESIRED_RETENTION = 0.9;
export const MAX_INTERVAL = 36500;

export interface Memory {
  stability: number; // days until R falls to 90%
  difficulty: number; // 1..10
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Probability of recall after `t` days at stability `s`. */
export const retrievability = (t: number, s: number): number => (1 + (FACTOR * t) / s) ** DECAY;

/** Whole days until recall drops to `r` (1..MAX_INTERVAL). */
export function interval(s: number, r = DESIRED_RETENTION): number {
  return clamp(Math.round((s / FACTOR) * (r ** (1 / DECAY) - 1)), 1, MAX_INTERVAL);
}

const initDifficulty = (g: Rating) => W[4] - Math.exp(W[5] * (g - 1)) + 1;

/** Memory after the first rating of a new card. */
export const initMemory = (g: Rating): Memory => ({ stability: W[g - 1], difficulty: clamp(initDifficulty(g), 1, 10) });

function nextDifficulty(d: number, g: Rating): number {
  const damped = d + (-W[6] * (g - 3) * (10 - d)) / 9; // linear damping toward 10
  return clamp(W[7] * initDifficulty(4) + (1 - W[7]) * damped, 1, 10); // mean reversion
}

function recallStability(d: number, s: number, r: number, g: Rating): number {
  const bonus = g === 2 ? W[15] : g === 4 ? W[16] : 1;
  return s * (1 + Math.exp(W[8]) * (11 - d) * s ** -W[9] * (Math.exp(W[10] * (1 - r)) - 1) * bonus);
}

function forgetStability(d: number, s: number, r: number): number {
  return Math.min(s, W[11] * d ** -W[12] * ((s + 1) ** W[13] - 1) * Math.exp(W[14] * (1 - r)));
}

/** Memory after rating `g` a card last seen `elapsed` days ago. Same-day reviews use the short-term formula. */
export function nextMemory(m: Memory, elapsed: number, g: Rating): Memory {
  const difficulty = nextDifficulty(m.difficulty, g);
  let stability: number;
  if (elapsed <= 0) stability = m.stability * Math.exp(W[17] * (g - 3 + W[18]));
  else {
    const r = retrievability(elapsed, m.stability);
    stability = g === 1 ? forgetStability(m.difficulty, m.stability, r) : recallStability(m.difficulty, m.stability, r, g);
  }
  return { stability: clamp(stability, 0.01, MAX_INTERVAL), difficulty };
}

/** Intervals for the four ratings, kept in order: again ≤ hard < good < easy (as in long-term FSRS schedulers). */
export function orderedIntervals(stabilities: readonly number[]): number[] {
  const [a0, h0, g0, e0] = stabilities.map((s) => interval(s));
  const again = Math.min(a0, h0);
  const hard = Math.max(h0, again + 1);
  const good = Math.max(g0, hard + 1);
  return [again, hard, good, Math.min(MAX_INTERVAL, Math.max(e0, good + 1))];
}
