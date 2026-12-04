// Flashcards from highlights and FSRS scheduling. Pure: "today" is always passed in.
import type { Annotation, Id, LabelKey } from "../types";
import { initMemory, nextMemory, orderedIntervals, RATINGS, type Memory, type Rating } from "./fsrs";

export const CARD_LABELS: readonly LabelKey[] = ["definition", "question"];

/** Upper interval (days) of boxes 1..4; longer intervals are box 5. The box is a display level only. */
export const BOX_LIMITS = [1, 3, 7, 15] as const;
export const MAX_BOX = BOX_LIMITS.length + 1;
/** Interval range shown under each box. */
export const BOX_RANGES = ["1 gün", "2–3 gün", "4–7 gün", "8–15 gün", "16+ gün"] as const;

export const boxFor = (days: number): number => {
  const i = BOX_LIMITS.findIndex((max) => days <= max);
  return i < 0 ? MAX_BOX : i + 1;
};

export const NO_ANSWER = "Cevap yok";

export interface CardFace {
  front: string;
  back: string;
}

export interface CardState {
  box: number; // 1..5, derived from the last interval
  due: string; // YYYY-MM-DD
  lastReviewed: string | null;
  /** FSRS memory; missing on a card never rated. */
  stability?: number;
  difficulty?: number;
  reps?: number;
  lapses?: number;
}

export interface Card extends CardFace, CardState {
  annotationId: Id;
  documentId: Id;
  courseId: Id | null;
  label: LabelKey;
  page: number;
  /** False for a question without a comment; such cards stay out of quizzes. */
  hasAnswer: boolean;
  /** Wrong options saved with an AI multiple-choice question; the quiz prefers them. */
  wrong?: string[];
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function firstWords(text: string, n: number): string {
  const words = text.split(" ");
  return words.length <= n ? text : `${words.slice(0, n).join(" ")} …`;
}

/** Term before ":" or "—", if it looks like a term (short, not the whole text). */
export function definitionTerm(text: string): string | null {
  const m = clean(text).match(/^(.{1,80}?)\s*(?::|—|–)\s*(\S.*)$/);
  return m ? m[1] : null;
}

/** Front/back for a Tanım or Soru highlight; null for other labels. */
export function cardFace(a: Pick<Annotation, "label" | "text" | "comment" | "page">): CardFace | null {
  const text = clean(a.text);
  const comment = a.comment.trim();
  if (a.label === "definition") {
    const term = definitionTerm(text);
    return {
      front: term ?? `Tanım (s. ${a.page}): ${firstWords(text, 6)}`,
      back: comment ? `${text}\n\n${comment}` : text,
    };
  }
  if (a.label === "question") return { front: text, back: comment || NO_ANSWER };
  return null;
}

/** YYYY-MM-DD in local time. */
export function isoDay(d: Date): string {
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return isoDay(new Date(y, m - 1, d + days));
}

/** Whole days from `a` to `b` (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  const t = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

export function newCardState(today: string): CardState {
  return { box: 1, due: today, lastReviewed: null };
}

/** Next state for each rating (index 0 = Tekrar … 3 = Kolay). */
export function schedule(state: CardState, today: string): CardState[] {
  const known = state.stability != null && state.difficulty != null;
  const elapsed = state.lastReviewed ? Math.max(0, daysBetween(state.lastReviewed, today)) : 0;
  const mems: Memory[] = RATINGS.map((g) => known
    ? nextMemory({ stability: state.stability!, difficulty: state.difficulty! }, elapsed, g)
    : initMemory(g));
  const days = orderedIntervals(mems.map((m) => m.stability));
  const reps = (state.reps ?? 0) + 1;
  const lapses = state.lapses ?? 0;
  return RATINGS.map((g, i) => ({
    box: boxFor(days[i]), due: addDays(today, days[i]), lastReviewed: today,
    stability: mems[i].stability, difficulty: mems[i].difficulty,
    reps, lapses: known && g === 1 ? lapses + 1 : lapses,
  }));
}

/** FSRS step for one rating. */
export const review = (state: CardState, rating: Rating, today: string): CardState => schedule(state, today)[rating - 1];

/** Short interval label: "1 g", "3 g", "2 ay", "1,5 yıl". */
export function intervalLabel(days: number): string {
  if (days < 30) return `${days} g`;
  if (days < 365) return `${Math.round(days / 30)} ay`;
  return `${(Math.round(days / 36.5) / 10).toLocaleString("tr-TR")} yıl`;
}

export const isDue = (s: CardState, today: string): boolean => s.due <= today;

/** Due cards first by due date, then by box (weakest first). */
export function dueCards<T extends CardState>(cards: T[], today: string): T[] {
  return cards.filter((c) => isDue(c, today)).sort((a, b) => a.due.localeCompare(b.due) || a.box - b.box);
}
