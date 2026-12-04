// Page-text index (table page_text, migration 017) and the library-wide search over it.
import type { SqlDb, SqlValue } from "./db/sql";
import { GROUP_LIMIT, indexFold, pickPages, queryWords, searchAll, type GlobalResults } from "./globalSearch";
import { toDocument } from "./repo";
import type { Document, Id, NoteKind } from "./types";

/** Pages per INSERT: 4 parameters each, well below SQLite's variable limit. */
const CHUNK = 200;
const INDEXED = "EXISTS (SELECT 1 FROM page_text p WHERE p.document_id = d.id AND p.page = 1)";
/** Recently read documents first, then by title. */
const DOC_ORDER = "d.last_opened_at IS NULL, d.last_opened_at DESC, d.title";

export class PageTextRepo {
  constructor(readonly db: SqlDb) {}

  /** Stored page texts (index 0 = page 1), or null when the document is not indexed yet. */
  async get(documentId: Id): Promise<string[] | null> {
    const rows = await this.db.all<{ page: number; text: string }>(
      "SELECT page, text FROM page_text WHERE document_id = ? ORDER BY page", [documentId]);
    if (!rows.length || Number(rows[0].page) !== 1) return null;
    const out: string[] = Array(Number(rows[rows.length - 1].page)).fill("");
    for (const r of rows) out[Number(r.page) - 1] = String(r.text ?? "");
    return out;
  }

  /** Stores every page. Written last chunk first, so the page 1 row (the "done" mark) lands last. */
  async save(documentId: Id, pages: readonly string[]): Promise<void> {
    for (let start = Math.floor((pages.length - 1) / CHUNK) * CHUNK; start >= 0; start -= CHUNK) {
      const slice = pages.slice(start, start + CHUNK);
      await this.db.run(
        `INSERT OR REPLACE INTO page_text (document_id, page, text, folded) VALUES ${slice.map(() => "(?, ?, ?, ?)").join(", ")}`,
        slice.flatMap((t, i) => [documentId, start + i + 1, t, indexFold(t)]),
      );
    }
  }

  /** Documents whose text is not stored yet, recently read first. */
  async missing(): Promise<Document[]> {
    return (await this.db.all(`SELECT d.* FROM document d WHERE NOT ${INDEXED} ORDER BY ${DOC_ORDER}`)).map(toDocument);
  }

  async progress(): Promise<{ done: number; total: number }> {
    const [r] = await this.db.all<{ total: number; done: number }>(`SELECT COUNT(*) AS total, COALESCE(SUM(${INDEXED}), 0) AS done FROM document d`);
    return { done: Number(r?.done ?? 0), total: Number(r?.total ?? 0) };
  }
}

/** One query over titles, indexed page text, highlights and notes. Pages not yet indexed are not searched. */
export async function searchLibrary(db: SqlDb, query: string, limit = GROUP_LIMIT): Promise<GlobalResults> {
  const words = queryWords(query);
  if (!words.length) return searchAll("", { documents: [], pages: [], highlights: [], notes: [] });
  const s = (v: SqlValue) => (v == null ? "" : String(v));
  const n = (v: SqlValue) => Number(v ?? 0);

  // The index answers with ids only; texts are read for the hits that are shown.
  const matching = (await db.all(
    `SELECT p.document_id, p.page FROM page_text p JOIN document d ON d.id = p.document_id
     WHERE ${words.map(() => "instr(p.folded, ?) > 0").join(" AND ")} ORDER BY ${DOC_ORDER}, p.page`, words,
  )).map((r) => ({ documentId: n(r.document_id), page: n(r.page) }));
  const chosen = pickPages(matching, limit);
  const order = new Map(chosen.map((p, i) => [`${p.documentId}:${p.page}`, i]));
  const pages = chosen.length
    ? (await db.all(
        `SELECT document_id, page, text FROM page_text WHERE (document_id, page) IN (VALUES ${chosen.map(() => "(?, ?)").join(", ")})`,
        chosen.flatMap((p) => [p.documentId, p.page]),
      ))
        .map((r) => ({ documentId: n(r.document_id), page: n(r.page), text: s(r.text) }))
        .sort((a, b) => order.get(`${a.documentId}:${a.page}`)! - order.get(`${b.documentId}:${b.page}`)!)
    : [];

  const [documents, highlights, notes] = await Promise.all([
    db.all(`SELECT d.id, d.title, c.name AS course FROM document d LEFT JOIN course c ON c.id = d.course_id ORDER BY ${DOC_ORDER}`),
    db.all(`SELECT a.id, a.document_id, a.page, a.text, a.comment FROM annotation a JOIN document d ON d.id = a.document_id
            WHERE a.text <> '' OR a.comment <> '' ORDER BY ${DOC_ORDER}, a.page, a.created_at`),
    db.all("SELECT id, title, kind, body FROM note ORDER BY updated_at DESC"),
  ]);
  return searchAll(query, {
    documents: documents.map((r) => ({ id: n(r.id), title: s(r.title), courseName: r.course == null ? null : s(r.course) })),
    pages,
    pageTotal: matching.length,
    highlights: highlights.map((r) => ({ id: n(r.id), documentId: n(r.document_id), page: n(r.page), text: s(r.text), comment: s(r.comment) })),
    notes: notes.map((r) => ({ id: n(r.id), title: s(r.title), kind: s(r.kind) as NoteKind, body: s(r.body) })),
  }, limit);
}
