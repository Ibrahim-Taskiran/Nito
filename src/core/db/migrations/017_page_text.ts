// v17 (search): text of every PDF page, extracted once with pdf.js and kept, for library-wide search and AI.
// `folded` is the Turkish-folded text with spaces collapsed (core/search fold), so search can use instr().
// FTS5 is not in sql.js (web, tests) and FTS tokenizers do not fold Turkish, so this is a plain table.
// A document counts as indexed once its page 1 row exists (pages are written last to first).
// IF NOT EXISTS: this migration may move to another slot when branches merge.
export default /* sql */ `
CREATE TABLE IF NOT EXISTS page_text (
  document_id  INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  page         INTEGER NOT NULL CHECK (page >= 1),
  text         TEXT NOT NULL,
  folded       TEXT NOT NULL,
  PRIMARY KEY (document_id, page)
) WITHOUT ROWID;
`;
