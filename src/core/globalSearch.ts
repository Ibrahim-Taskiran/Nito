// Library-wide search: titles, PDF page text, highlights and notes in one query. Pure: no DB, no DOM.
// Matching is Turkish-aware (core/search fold) and needs every word of the query, in any order.
import { fold, foldQuery } from "./search";
import type { Id, NoteKind } from "./types";

/** A piece of a snippet; `hit` pieces are the matched words (shown bold). */
export interface SnippetPart {
  text: string;
  hit: boolean;
}

export interface DocumentHit { documentId: Id; parts: SnippetPart[] }
export interface PageHit { documentId: Id; page: number; parts: SnippetPart[]; /** Phrase for the reader's in-PDF search. */ term: string }
export interface HighlightHit { annotationId: Id; documentId: Id; page: number; parts: SnippetPart[]; /** Matched the comment, not the text. */ inComment: boolean }
export interface NoteHit { noteId: Id; title: string; kind: NoteKind; parts: SnippetPart[] }

export interface GlobalResults {
  documents: DocumentHit[];
  pages: PageHit[];
  highlights: HighlightHit[];
  notes: NoteHit[];
  /** Matches before the limits. */
  totals: { documents: number; pages: number; highlights: number; notes: number };
}

export interface SearchSources {
  documents: readonly { id: Id; title: string; courseName: string | null }[];
  /** Candidate pages (already narrowed by the index); `pageTotal` counts every matching page. */
  pages: readonly { documentId: Id; page: number; text: string }[];
  pageTotal?: number;
  highlights: readonly { id: Id; documentId: Id; page: number; text: string; comment: string }[];
  notes: readonly { id: Id; title: string; kind: NoteKind; body: string }[];
}

export const GROUP_LIMIT = 50;
/** At most this many page hits per document, so one long PDF does not fill the list. */
export const PAGES_PER_DOCUMENT = 5;
const RADIUS = 60;

/** Folded words of the query, longest first (the longest is the most selective for the index). */
export function queryWords(query: string): string[] {
  const q = foldQuery(query);
  return q ? [...new Set(q.split(" "))].sort((a, b) => b.length - a.length) : [];
}

/** The folded text as the index stores it: whitespace runs collapsed, so a phrase finds it with instr(). */
export const indexFold = (text: string): string => fold(text).replace(/ +/g, " ");

const hasAll = (folded: string, words: readonly string[]) => words.every((w) => folded.includes(w));
const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phraseOf = (query: string) => new RegExp(foldQuery(query).split(" ").map(escape).join(" +"));

/** Markdown or sanitised HTML note body as plain text. */
export function plainText(body: string): string {
  return body
    .replace(/<[^>]*>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/(^|\n)\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/g, "$1")
    .replace(/[*_`~]{1,3}/g, "");
}

/**
 * Snippet of `text` around the match: the whole phrase if it occurs, else the first query word,
 * with about RADIUS characters on each side. Every query word inside the window is marked.
 * Null when not all words occur.
 */
export function snippet(text: string, query: string, radius = RADIUS): SnippetPart[] | null {
  const words = queryWords(query);
  const folded = fold(text); // same length as text, so offsets carry over
  if (!words.length || !hasAll(folded, words)) return null;
  const phrase = phraseOf(query).exec(folded);
  const at = phrase ? phrase.index : Math.min(...words.map((w) => folded.indexOf(w)));
  const len = phrase ? phrase[0].length : words.find((w) => folded.indexOf(w) === at)!.length;
  let from = Math.max(0, at - radius);
  let to = Math.min(text.length, at + len + radius);
  // Do not cut words in half at the edges.
  if (from > 0) { const sp = text.indexOf(" ", from); if (sp >= 0 && sp < at) from = sp + 1; }
  if (to < text.length) { const sp = text.lastIndexOf(" ", to); if (sp > at + len) to = sp; }

  const marks: [number, number][] = [];
  for (const w of words)
    for (let i = folded.indexOf(w, from); i >= 0 && i + w.length <= to; i = folded.indexOf(w, i + w.length)) marks.push([i, i + w.length]);
  marks.sort((a, b) => a[0] - b[0]);

  const parts: SnippetPart[] = [];
  const push = (s: string, hit: boolean) => {
    const t = s.replace(/\s+/g, " ");
    if (!t) return;
    const last = parts[parts.length - 1];
    if (last && last.hit === hit) last.text += t;
    else parts.push({ text: t, hit });
  };
  if (from > 0) push("…", false);
  let pos = from;
  for (const [s, e] of marks) {
    if (e <= pos) continue;
    push(text.slice(pos, Math.max(pos, s)), false);
    push(text.slice(Math.max(pos, s), e), true);
    pos = e;
  }
  push(text.slice(pos, to), false);
  if (to < text.length) push("…", false);
  if (parts[0] && !parts[0].hit) parts[0].text = parts[0].text.trimStart();
  return parts;
}

/** Picks page hits in order with a per-document cap. Works on ids only, so the index can stay on disk. */
export function pickPages<T extends { documentId: Id }>(rows: readonly T[], limit = GROUP_LIMIT, perDocument = PAGES_PER_DOCUMENT): T[] {
  const seen = new Map<Id, number>();
  const out: T[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const n = seen.get(r.documentId) ?? 0;
    if (n >= perDocument) continue;
    seen.set(r.documentId, n + 1);
    out.push(r);
  }
  return out;
}

/** Runs the query over every source; groups keep source order and are cut at `limit`. */
export function searchAll(query: string, src: SearchSources, limit = GROUP_LIMIT): GlobalResults {
  const words = queryWords(query);
  const empty: GlobalResults = { documents: [], pages: [], highlights: [], notes: [], totals: { documents: 0, pages: 0, highlights: 0, notes: 0 } };
  if (!words.length) return empty;
  const phrase = phraseOf(query);

  const documents: DocumentHit[] = [];
  for (const d of src.documents) {
    if (!hasAll(fold(`${d.title} ${d.courseName ?? ""}`), words)) continue;
    // The course name may hold some of the words; the title alone is shown.
    documents.push({ documentId: d.id, parts: snippet(d.title, query) ?? [{ text: d.title, hit: false }] });
  }

  const pages: PageHit[] = [];
  for (const p of src.pages) {
    const parts = snippet(p.text, query);
    if (!parts) continue;
    const exact = phrase.exec(fold(p.text));
    pages.push({ documentId: p.documentId, page: p.page, parts, term: exact ? p.text.substr(exact.index, exact[0].length) : words[0] });
  }

  const highlights: HighlightHit[] = [];
  for (const h of src.highlights) {
    const inText = snippet(h.text, query);
    const parts = inText ?? snippet(h.comment, query) ?? snippet(`${h.text} — ${h.comment}`, query);
    if (parts) highlights.push({ annotationId: h.id, documentId: h.documentId, page: h.page, parts, inComment: !inText });
  }

  const notes: NoteHit[] = [];
  for (const n of src.notes) {
    const body = plainText(n.body);
    const parts = snippet(body, query) ?? snippet(n.title, query) ?? snippet(`${n.title} — ${body}`, query);
    if (parts) notes.push({ noteId: n.id, title: n.title, kind: n.kind, parts });
  }

  return {
    documents: documents.slice(0, limit),
    pages: pages.slice(0, limit),
    highlights: highlights.slice(0, limit),
    notes: notes.slice(0, limit),
    totals: { documents: documents.length, pages: Math.max(src.pageTotal ?? 0, pages.length), highlights: highlights.length, notes: notes.length },
  };
}
