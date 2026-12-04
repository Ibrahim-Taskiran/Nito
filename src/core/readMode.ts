// Reading modes for PDF pages: a CSS filter on the page bitmap. In Gece the ink layer also flips lightness (hue kept), so a black pen stays readable. Pure.

export type ReadMode = "normal" | "sepia" | "night";

export const READ_MODES: { key: ReadMode; name: string }[] = [
  { key: "normal", name: "Normal" },
  { key: "sepia", name: "Sepya" },
  { key: "night", name: "Gece" },
];

export const READ_FILTER: Record<ReadMode, string> = {
  normal: "none",
  sepia: "sepia(0.55) brightness(0.96) contrast(0.95)",
  night: "invert(1) hue-rotate(180deg) contrast(0.88) brightness(0.95)",
};

/** Anything else (missing, old, tampered) means Normal. */
export const parseReadMode = (v: unknown): ReadMode => (v === "sepia" || v === "night" ? v : "normal");
