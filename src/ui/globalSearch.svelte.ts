// Library-wide search state ("Her yerde ara") and the background page-text indexer.
import type { GlobalResults, HighlightHit, NoteHit, PageHit } from "../core/globalSearch";
import { PageTextRepo, searchLibrary } from "../core/searchIndex";
import type { Id } from "../core/types";
import type { Library } from "./library.svelte";
import { notesFor } from "./notes.svelte";
import { idle, indexedTexts } from "./pageText";

/** Builds the page_text index one document at a time in idle time; never blocks start-up or the reader. */
class Indexer {
  /** Shown as "Dizin hazırlanıyor: done/total"; null when nothing is left. */
  progress = $state<{ done: number; total: number } | null>(null);
  private running = false;
  private again = false;
  /** Documents whose PDF could not be read this session (missing file, broken PDF). */
  private failed = new Set<Id>();
  private readonly repo: PageTextRepo;

  constructor(readonly lib: Library) {
    this.repo = new PageTextRepo(lib.platform.db);
  }

  /** Phones keep one PDF in memory at a time: wait while the reader is open there. */
  private busy(): boolean {
    return this.lib.platform.mobile && (this.lib.opened != null || this.lib.split != null);
  }

  /** Starts (or re-checks, after documents were added) the background run. */
  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    void this.run().finally(() => (this.running = false));
  }

  private async run(): Promise<void> {
    do {
      this.again = false;
      for (;;) {
        await idle();
        while (this.busy()) await new Promise((r) => setTimeout(r, 2000));
        const todo = (await this.repo.missing()).filter((d) => !this.failed.has(d.id));
        const p = await this.repo.progress();
        this.progress = todo.length ? { done: p.done, total: p.total - this.failed.size } : null;
        if (!todo.length) break;
        await indexedTexts(this.lib.platform, todo[0], true).catch(() => this.failed.add(todo[0].id));
      }
    } while (this.again);
    this.progress = null;
  }
}

const indexers = new WeakMap<Library, Indexer>();

export function indexerFor(lib: Library): Indexer {
  let i = indexers.get(lib);
  if (!i) indexers.set(lib, (i = new Indexer(lib)));
  return i;
}

/**
 * Starts the indexer a few seconds after start-up, then again whenever the number of documents changes
 * (PDFs added by hand or by a watched folder).
 */
export function startIndexing(lib: Library, delayMs = 3000): () => void {
  let last = -1;
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timer = undefined;
    last = lib.counts.all;
    indexerFor(lib).kick();
  }, delayMs);
  const stop = $effect.root(() => {
    $effect(() => {
      const n = lib.counts.all;
      if (timer === undefined && n !== last) {
        last = n;
        indexerFor(lib).kick();
      }
    });
  });
  return () => {
    clearTimeout(timer);
    stop();
  };
}

const EMPTY: GlobalResults = { documents: [], pages: [], highlights: [], notes: [], totals: { documents: 0, pages: 0, highlights: 0, notes: 0 } };

/** Results of the last query. Opening a hit goes through the library like other back-links. */
export class GlobalSearch {
  results = $state<GlobalResults>(EMPTY);
  /** Query the results belong to. */
  query = $state("");
  busy = $state(false);

  constructor(readonly lib: Library) {}

  /** Titles of every document (the library list may be filtered). */
  private titles = new Map<Id, string>();

  async run(query: string): Promise<void> {
    this.busy = true;
    try {
      const [r, docs] = await Promise.all([searchLibrary(this.lib.platform.db, query), this.lib.repo.listDocuments()]);
      if (query !== this.lib.query) return; // a newer query is on its way
      this.titles = new Map(docs.map((d) => [d.id, d.title]));
      this.results = r;
      this.query = query;
    } finally {
      this.busy = false;
    }
  }

  docTitle(id: Id): string {
    return this.titles.get(id) ?? "Belge";
  }

  private async doc(id: Id) {
    return this.lib.documents.find((d) => d.id === id) ?? (await this.lib.repo.getDocument(id));
  }

  async openDocument(id: Id): Promise<void> {
    const d = await this.doc(id);
    if (d) await this.lib.resume(d);
  }

  /** Reader at that page, with the in-PDF search bar showing the match. */
  async openPage(h: PageHit): Promise<void> {
    const d = await this.doc(h.documentId);
    if (!d) return;
    this.lib.openQuery = h.term;
    await this.lib.open(d, h.page);
  }

  async openHighlight(h: HighlightHit): Promise<void> {
    const d = await this.doc(h.documentId);
    if (!d) return;
    this.lib.pendingFocus = { documentId: d.id, annotationId: h.annotationId, page: h.page };
    await this.lib.open(d, h.page);
  }

  /** Notes screen with every filter cleared, so the note is in the list. */
  async openNote(h: NoteHit): Promise<void> {
    const notes = notesFor(this.lib);
    notes.courseFilter = "all";
    notes.kindFilter = "all";
    await notes.refresh();
    await notes.select(h.noteId);
    this.lib.section = "notes";
  }
}

const searches = new WeakMap<Library, GlobalSearch>();

export function searchFor(lib: Library): GlobalSearch {
  let s = searches.get(lib);
  if (!s) searches.set(lib, (s = new GlobalSearch(lib)));
  return s;
}
