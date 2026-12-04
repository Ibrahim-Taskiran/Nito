// PDF page text. Read from the page_text index; a document not indexed yet is extracted with pdf.js once and stored.
import { PageTextRepo } from "../core/searchIndex";
import type { Document, Id } from "../core/types";
import type { Platform } from "../platform/types";
import { openPdf } from "./pdf";

/** Waits for idle time (or a short timeout where requestIdleCallback is missing). */
export const idle = (): Promise<void> =>
  new Promise((r) => {
    const ric = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
    if (ric) ric(() => r(), { timeout: 1000 });
    else setTimeout(r, 50);
  });

async function extract(platform: Platform, doc: Document, yieldEvery: number): Promise<string[]> {
  const pdf = await openPdf(await platform.storage.read(doc.filePath));
  try {
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      if (yieldEvery && n % yieldEvery === 0) await idle();
      const content = await (await pdf.getPage(n)).getTextContent();
      pages.push(content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join(" "));
    }
    return pages;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** One extraction per document at a time, shared by the reader-side callers and the background indexer. */
const inflight = new Map<Id, Promise<string[]>>();

/** Stored texts, or extracts and stores them. `background` yields to the UI between pages. */
export function indexedTexts(platform: Platform, doc: Document, background = false): Promise<string[]> {
  let p = inflight.get(doc.id);
  if (!p) {
    p = (async () => {
      const repo = new PageTextRepo(platform.db);
      const stored = await repo.get(doc.id);
      if (stored) return stored;
      const pages = await extract(platform, doc, background ? 4 : 0);
      // The document may have been deleted meanwhile; the foreign key then refuses the rows.
      await repo.save(doc.id, pages).catch((e) => console.warn("page text not stored", e));
      return pages;
    })().finally(() => inflight.delete(doc.id));
    inflight.set(doc.id, p);
  }
  return p;
}

const cache = new Map<string, Promise<string[]>>();

/** Page texts for AI and transcripts, kept in memory per file hash for the session. */
export function pageTexts(platform: Platform, doc: Document): Promise<string[]> {
  let p = cache.get(doc.fileHash);
  if (!p) {
    p = indexedTexts(platform, doc);
    // A failed read should be retried next time, not cached.
    p.catch(() => cache.delete(doc.fileHash));
    cache.set(doc.fileHash, p);
  }
  return p;
}
