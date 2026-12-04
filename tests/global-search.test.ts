import { describe, expect, it } from "vitest";
import { pickPages, plainText, queryWords, searchAll, snippet, type SnippetPart } from "../src/core/globalSearch";
import { PageTextRepo, searchLibrary } from "../src/core/searchIndex";
import { freshRepo } from "./helpers";

const marked = (parts: SnippetPart[] | null) => (parts ?? []).map((p) => (p.hit ? `[${p.text}]` : p.text)).join("");

describe("global search core", () => {
  it("folds query words, longest first", () => {
    expect(queryWords("  IŞIK  ağ ışık ")).toEqual(["isik", "ag"]);
    expect(queryWords("   ")).toEqual([]);
  });

  it("snippets mark every word, Turkish-insensitive, with a window", () => {
    expect(marked(snippet("Kapsülleme sınavda çıkar", "kapsulleme SINAV"))).toBe("[Kapsülleme] [sınav]da çıkar");
    expect(snippet("TCP üç yollu el sıkışma", "udp")).toBeNull();
    expect(snippet("TCP üç yollu", "tcp udp")).toBeNull(); // all words needed
    const long = `${"a ".repeat(100)}hedef kelime ${"b ".repeat(100)}`;
    const s = marked(snippet(long, "hedef"));
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(s).toContain("[hedef]");
    expect(s.length).toBeLessThan(150);
    // Phrase across a line break / double space still matches as a phrase.
    expect(marked(snippet("ağ\n  katmanı", "ağ katmanı"))).toBe("[ağ] [katmanı]");
  });

  it("note bodies are searched as plain text", () => {
    expect(plainText("## Başlık\n**kalın** [bağlantı](nito://annotation/3) <b>x</b>&amp;y")).toBe("Başlık\nkalın bağlantı  x &y");
  });

  it("caps page hits per document", () => {
    const rows = [1, 1, 1, 2, 1, 3].map((documentId, i) => ({ documentId, page: i + 1 }));
    expect(pickPages(rows, 4, 2).map((r) => `${r.documentId}:${r.page}`)).toEqual(["1:1", "1:2", "2:4", "3:6"]);
  });

  it("groups hits from every source", () => {
    const r = searchAll("protokol", {
      documents: [{ id: 1, title: "Hafta 5 Protokoller", courseName: "Ağlar" }, { id: 2, title: "Özet", courseName: null }],
      pages: [{ documentId: 2, page: 3, text: "Bir protokol iletişim kuralıdır." }],
      highlights: [{ id: 7, documentId: 2, page: 3, text: "kural", comment: "protokol tanımı" }],
      notes: [{ id: 9, title: "Ders notu", kind: "transcript", body: "Hoca **protokol** dedi" }],
    });
    expect(r.documents.map((d) => d.documentId)).toEqual([1]);
    expect(marked(r.pages[0].parts)).toBe("Bir [protokol] iletişim kuralıdır.");
    expect(r.pages[0].term).toBe("protokol");
    expect(r.highlights[0]).toMatchObject({ annotationId: 7, inComment: true });
    expect(marked(r.notes[0].parts)).toBe("Hoca [protokol] dedi");
    expect(r.totals).toEqual({ documents: 1, pages: 1, highlights: 1, notes: 1 });
    // Course name counts for titles: "ağlar protokol" finds document 1.
    expect(searchAll("ağlar protokol", { documents: [{ id: 1, title: "Protokoller", courseName: "Ağlar" }], pages: [], highlights: [], notes: [] }).documents).toHaveLength(1);
  });
});

describe("page text index", () => {
  it("stores pages, reports progress, searches and cascades on delete", async () => {
    const repo = await freshRepo();
    const idx = new PageTextRepo(repo.db);
    const a = await repo.addDocument({ courseId: null, title: "Hafta 1", filePath: "a.pdf", fileHash: "a" });
    const b = await repo.addDocument({ courseId: null, title: "Özet", filePath: "b.pdf", fileHash: "b" });
    expect(await idx.get(a)).toBeNull();
    expect(await idx.progress()).toEqual({ done: 0, total: 2 });

    const pages = Array.from({ length: 450 }, (_, i) => `Sayfa ${i + 1}`);
    pages[301] = "Kapsülleme  SINAVDA çıkar";
    await idx.save(a, pages);
    expect((await idx.get(a))?.length).toBe(450);
    expect((await idx.get(a))?.[301]).toBe("Kapsülleme  SINAVDA çıkar");
    expect((await idx.missing()).map((d) => d.id)).toEqual([b]);
    expect(await idx.progress()).toEqual({ done: 1, total: 2 });

    const note = await repo.addNote({ documentId: b, courseId: null, kind: "free", title: "Serbest", body: "kapsulleme sinavda notu" });
    const ann = await repo.addAnnotation({ documentId: b, page: 1, rects: [], label: "important", text: "Kapsülleme" });
    const r = await searchLibrary(repo.db, "kapsülleme sınavda");
    expect(r.pages.map((p) => [p.documentId, p.page])).toEqual([[a, 302]]);
    expect(r.pages[0].term).toBe("Kapsülleme  SINAVDA");
    expect(r.notes.map((x) => x.noteId)).toEqual([note]);
    expect((await searchLibrary(repo.db, "kapsülleme")).highlights.map((h) => h.annotationId)).toEqual([ann]);
    expect((await searchLibrary(repo.db, "sayfa")).pages).toHaveLength(5); // per-document cap
    expect((await searchLibrary(repo.db, "sayfa")).totals.pages).toBe(449);

    await repo.deleteDocument(a);
    expect((await repo.db.all("SELECT COUNT(*) AS c FROM page_text"))[0]).toEqual({ c: 0 });
  });
});
