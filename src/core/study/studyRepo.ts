// Data access for the Study Center. Reuses Repo for shared tables; owns card_review.
import { draftToAnnotation, type DraftCard } from "../ai/cards";
import type { Row, SqlDb, SqlValue } from "../db/sql";
import { Repo, toAnnotation, toDocument } from "../repo";
import type { Annotation, Document, Id } from "../types";
import { CARD_LABELS, NO_ANSWER, cardFace, newCardState, type Card, type CardState } from "./cards";
import { cornellNote, cornellTitle } from "./markdown";
import type { PackDocument } from "./pack";

export interface CourseProgress {
  courseId: Id | null;
  name: string;
  read: number;
  total: number;
  /** Study time on the course's documents. */
  studyMs: number;
}

export interface DocHighlight {
  ann: Annotation;
  doc: Document;
}

function parseWrong(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  } catch {
    return [];
  }
}

const courseWhere = (courseId: Id | null, col = "d.course_id"): [string, SqlValue[]] =>
  courseId == null ? ["1", []] : [`${col} = ?`, [courseId]];

const DOC_MS = "(SELECT SUM(t.ms) FROM study_time t WHERE t.document_id = d.id)";

export class StudyRepo {
  readonly repo: Repo;
  constructor(readonly db: SqlDb) {
    this.repo = new Repo(db);
  }

  /** Flashcards (Tanım + Soru highlights) with their review state; new cards are due today. */
  async listCards(courseId: Id | null, today: string): Promise<Card[]> {
    const [where, params] = courseWhere(courseId);
    const rows = await this.db.all(
      `SELECT a.*, d.course_id, r.box, r.due, r.last_reviewed, r.stability, r.difficulty, r.reps, r.lapses, ch.wrong AS ch_wrong
       FROM annotation a JOIN document d ON d.id = a.document_id
       LEFT JOIN card_review r ON r.annotation_id = a.id
       LEFT JOIN card_choice ch ON ch.annotation_id = a.id
       WHERE a.label IN (${CARD_LABELS.map(() => "?").join(", ")}) AND ${where}
       ORDER BY d.week IS NULL, d.week, d.title, a.page, a.created_at`,
      [...CARD_LABELS, ...params],
    );
    return rows.flatMap((r) => {
      const a = toAnnotation(r);
      const face = cardFace(a);
      if (!face) return [];
      const state: CardState = r.due == null
        ? newCardState(today)
        : {
          box: Number(r.box), due: String(r.due), lastReviewed: r.last_reviewed == null ? null : String(r.last_reviewed),
          ...(r.stability == null || r.difficulty == null ? {} : { stability: Number(r.stability), difficulty: Number(r.difficulty) }),
          reps: Number(r.reps ?? 0), lapses: Number(r.lapses ?? 0),
        };
      return [{
        ...face, ...state,
        annotationId: a.id, documentId: a.documentId, courseId: r.course_id == null ? null : Number(r.course_id),
        label: a.label, page: a.page, hasAnswer: face.back !== NO_ANSWER && face.back.trim() !== "",
        ...(r.ch_wrong == null ? {} : { wrong: parseWrong(String(r.ch_wrong)) }),
      }];
    });
  }

  /** Saves reviewed AI drafts as Tanım / Soru cards (no rects: they come from the whole page). Returns the new ids. */
  async saveAiCards(documentId: Id, drafts: readonly DraftCard[]): Promise<Id[]> {
    const ids: Id[] = [];
    for (const d of drafts) {
      const a = draftToAnnotation(d);
      const id = await this.repo.addAnnotation({ documentId, page: d.page, rects: [], label: a.label, text: a.text, comment: a.comment });
      if (a.wrong.length) await this.db.run("INSERT INTO card_choice (annotation_id, wrong) VALUES (?, ?)", [id, JSON.stringify(a.wrong)]);
      ids.push(id);
    }
    return ids;
  }

  async saveReview(annotationId: Id, s: CardState): Promise<void> {
    await this.db.run(
      `INSERT OR REPLACE INTO card_review (annotation_id, box, due, last_reviewed, stability, difficulty, reps, lapses)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [annotationId, s.box, s.due, s.lastReviewed, s.stability ?? null, s.difficulty ?? null, s.reps ?? 0, s.lapses ?? 0],
    );
  }

  /** "Sınav" highlights with their documents, in week/page order. */
  async examHighlights(courseId: Id | null): Promise<DocHighlight[]> {
    const [where, params] = courseWhere(courseId);
    const rows = await this.db.all(
      `SELECT a.*, d.id AS d_id, d.course_id, d.title, d.week, d.file_path, d.file_hash, d.read_status, d.favorite, d.added_at, d.updated_at
       FROM annotation a JOIN document d ON d.id = a.document_id
       WHERE a.label = 'exam' AND ${where}
       ORDER BY d.week IS NULL, d.week, d.title, a.page`,
      params,
    );
    return rows.map((r) => ({ ann: toAnnotation(r), doc: toDocument({ ...r, id: r.d_id }) }));
  }

  /** Read/total per course; documents without a course appear as "Derssiz". */
  async courseProgress(): Promise<CourseProgress[]> {
    const rows = await this.db.all(
      `SELECT c.id, c.name, COUNT(d.id) AS total, COALESCE(SUM(d.read_status = 'read'), 0) AS read,
         COALESCE(SUM(${DOC_MS}), 0) AS ms
       FROM course c LEFT JOIN document d ON d.course_id = c.id
       GROUP BY c.id ORDER BY c.sort_order, c.name`,
    );
    const progress = (r: Row) => ({ read: Number(r.read), total: Number(r.total), studyMs: Number(r.ms) });
    const out: CourseProgress[] = rows.map((r) => ({ courseId: Number(r.id), name: String(r.name), ...progress(r) }));
    const [loose] = await this.db.all(
      `SELECT COUNT(*) AS total, COALESCE(SUM(read_status = 'read'), 0) AS read, COALESCE(SUM(${DOC_MS}), 0) AS ms
       FROM document d WHERE course_id IS NULL`,
    );
    if (Number(loose?.total ?? 0) > 0) out.push({ courseId: null, name: "Derssiz", ...progress(loose) });
    return out;
  }

  /** Adds stopwatch time to a document's total for `day` (YYYY-MM-DD). */
  async addStudyTime(documentId: Id, ms: number, day: string): Promise<void> {
    if (ms <= 0) return;
    await this.db.run(
      `INSERT INTO study_time (document_id, day, ms) VALUES (?, ?, ?)
       ON CONFLICT (document_id, day) DO UPDATE SET ms = ms + excluded.ms`,
      [documentId, day, Math.round(ms)],
    );
  }

  /** Total study time per document (only documents with time). */
  async studyTimes(): Promise<Map<Id, number>> {
    const rows = await this.db.all("SELECT document_id, SUM(ms) AS ms FROM study_time GROUP BY document_id");
    return new Map(rows.map((r) => [Number(r.document_id), Number(r.ms)]));
  }

  /** Study time per day (all documents) and the days with a card review, for the streak. */
  async activity(): Promise<{ studyMs: Map<string, number>; reviewDays: string[] }> {
    const [time, rev] = await Promise.all([
      this.db.all("SELECT day, SUM(ms) AS ms FROM study_time GROUP BY day"),
      this.db.all("SELECT DISTINCT last_reviewed AS day FROM card_review WHERE last_reviewed IS NOT NULL"),
    ]);
    return { studyMs: new Map(time.map((r) => [String(r.day), Number(r.ms)])), reviewDays: rev.map((r) => String(r.day)) };
  }

  async documents(courseId: Id | null): Promise<Document[]> {
    return this.repo.listDocuments(courseId == null ? { kind: "all" } : { kind: "course", courseId });
  }

  /** Builds a Cornell template from the document's highlights and saves it as a 'template' note. */
  async createCornellNote(doc: Document): Promise<Id> {
    const anns = await this.repo.listAnnotations(doc.id);
    return this.repo.addNote({
      documentId: doc.id, courseId: doc.courseId, kind: "template",
      title: cornellTitle(doc), body: cornellNote(doc, anns),
    });
  }

  /** Everything a course pack needs (courseId null = documents without a course); unreadable PDFs come back as null. */
  async packDocuments(courseId: Id | null, read: (rel: string) => Promise<Uint8Array>): Promise<PackDocument[]> {
    const docs = (await this.documents(courseId)).filter((d) => d.courseId === courseId);
    return Promise.all(docs.map(async (doc) => ({
      doc,
      anns: await this.repo.listAnnotations(doc.id),
      pdf: await read(doc.filePath).catch(() => null),
    })));
  }
}
