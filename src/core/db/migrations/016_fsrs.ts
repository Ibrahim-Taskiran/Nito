// v16: FSRS memory per card. `box` stays as a display level (1..5) derived from the interval.
// Old Leitner rows start with stability = their box interval (1, 2, 4, 8, 16 days) and medium difficulty.
export default /* sql */ `
ALTER TABLE card_review ADD COLUMN stability REAL;
ALTER TABLE card_review ADD COLUMN difficulty REAL;
ALTER TABLE card_review ADD COLUMN reps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE card_review ADD COLUMN lapses INTEGER NOT NULL DEFAULT 0;
UPDATE card_review SET difficulty = 5,
  stability = CASE box WHEN 1 THEN 1 WHEN 2 THEN 2 WHEN 3 THEN 4 WHEN 4 THEN 8 ELSE 16 END;
`;
