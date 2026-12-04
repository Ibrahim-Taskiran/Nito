<script lang="ts">
  import { FileText, Highlighter, NotebookPen, ScanText, X } from "@lucide/svelte";
  import type { SnippetPart } from "../../core/globalSearch";
  import type { Library } from "../library.svelte";
  import { KIND_NAMES } from "../notes.svelte";
  import { indexerFor, searchFor } from "../globalSearch.svelte";

  /** "Her yerde ara": titles, PDF text, highlights and notes for the TopBar query, grouped. */
  let { lib }: { lib: Library } = $props();
  // svelte-ignore state_referenced_locally
  const search = searchFor(lib);
  // svelte-ignore state_referenced_locally
  const indexer = indexerFor(lib);
  const r = $derived(search.results);
  const total = $derived(r.totals.documents + r.totals.pages + r.totals.highlights + r.totals.notes);

  // Re-run while typing (debounced) and when indexing adds pages.
  $effect(() => {
    const q = lib.query;
    void indexer.progress?.done;
    const t = setTimeout(() => void search.run(q), 200);
    return () => clearTimeout(t);
  });

  const more = (shown: number, all: number) => (all > shown ? `${shown} / ${all}` : String(all));
</script>

{#snippet text(parts: SnippetPart[])}
  {#each parts as p, i (i)}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}
{/snippet}

<main class="search-view">
  <header class="head">
    <div class="titlerow">
      <h1>Arama</h1>
      {#if search.query}<span class="n-badge">{total} sonuç</span>{/if}
      <button class="close" aria-label="Aramayı kapat" title="Kütüphaneye dön" onclick={() => (lib.section = "library")}><X size={20} /></button>
    </div>
    {#if indexer.progress}
      <p class="status" role="status">Dizin hazırlanıyor: {indexer.progress.done}/{indexer.progress.total} belge. Henüz taranmayan PDF'ler sonuçlarda yok.</p>
    {/if}
  </header>

  <div class="scroll">
    {#if !lib.query.trim()}
      <div class="n-empty"><p><strong>Kütüphanende ara</strong></p><p>PDF metinleri, vurgular, yorumlar, notlar ve belge adları birlikte aranır.</p></div>
    {:else if search.query && !total}
      <div class="n-empty"><p><strong>“{search.query}”</strong> hiçbir yerde bulunamadı.</p></div>
    {:else}
      {#if r.documents.length}
        <section class="group" aria-label="Belgeler">
          <h2><FileText size={18} aria-hidden="true" />Belgeler <span class="n-badge">{more(r.documents.length, r.totals.documents)}</span></h2>
          {#each r.documents as h (h.documentId)}
            <button class="hit" onclick={() => search.openDocument(h.documentId)}><span class="snip">{@render text(h.parts)}</span></button>
          {/each}
        </section>
      {/if}
      {#if r.pages.length}
        <section class="group" aria-label="PDF içeriği">
          <h2><ScanText size={18} aria-hidden="true" />PDF içeriği <span class="n-badge">{more(r.pages.length, r.totals.pages)} sayfa</span></h2>
          {#each r.pages as h (`${h.documentId}:${h.page}`)}
            <button class="hit" onclick={() => search.openPage(h)}>
              <span class="meta">{search.docTitle(h.documentId)} · s. {h.page}</span>
              <span class="snip">{@render text(h.parts)}</span>
            </button>
          {/each}
        </section>
      {/if}
      {#if r.highlights.length}
        <section class="group" aria-label="Vurgular">
          <h2><Highlighter size={18} aria-hidden="true" />Vurgular <span class="n-badge">{more(r.highlights.length, r.totals.highlights)}</span></h2>
          {#each r.highlights as h (h.annotationId)}
            <button class="hit" onclick={() => search.openHighlight(h)}>
              <span class="meta">{search.docTitle(h.documentId)} · s. {h.page}{h.inComment ? " · yorum" : ""}</span>
              <span class="snip">{@render text(h.parts)}</span>
            </button>
          {/each}
        </section>
      {/if}
      {#if r.notes.length}
        <section class="group" aria-label="Notlar">
          <h2><NotebookPen size={18} aria-hidden="true" />Notlar <span class="n-badge">{more(r.notes.length, r.totals.notes)}</span></h2>
          {#each r.notes as h (h.noteId)}
            <button class="hit" onclick={() => search.openNote(h)}>
              <span class="meta">{h.title || "Adsız not"} · {KIND_NAMES[h.kind] ?? h.kind}</span>
              <span class="snip">{@render text(h.parts)}</span>
            </button>
          {/each}
        </section>
      {/if}
    {/if}
  </div>
</main>

<style>
  .search-view { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .head { display: grid; gap: 8px; padding: 8px 28px 6px; }
  .titlerow { display: flex; align-items: center; gap: 12px; }
  h1 { font-size: 30px; line-height: 38px; font-weight: 700; letter-spacing: -0.02em; margin: 0; }
  .close {
    margin-left: auto; width: var(--hit); height: var(--hit); display: grid; place-items: center; border: 0; border-radius: 50%;
    background: transparent; color: var(--text-2); cursor: pointer;
  }
  .close:hover { background: var(--surface-2); color: var(--text); }
  .status { margin: 0; color: var(--text-2); font-size: 13px; }
  .scroll { flex: 1; overflow-y: auto; padding: 4px 28px 40px; }
  .group { display: grid; gap: 6px; max-width: 860px; }
  .group + .group { margin-top: 18px; }
  h2 { display: flex; align-items: center; gap: 8px; margin: 10px 2px 4px; font: 700 15px/20px var(--font); color: var(--text); }
  h2 :global(svg) { color: var(--accent-strong); }
  .hit {
    display: grid; gap: 3px; text-align: left; min-height: var(--hit); padding: 10px 14px; border: 1px solid var(--border);
    border-radius: var(--radius-sm); background: var(--surface); color: var(--text); cursor: pointer; font: inherit; touch-action: manipulation;
  }
  .hit:hover, .hit:focus-visible { border-color: var(--accent); }
  .meta { font: 600 12px/16px var(--font-label); color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .snip { font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
  mark { background: transparent; color: inherit; font-weight: 800; text-decoration: underline 2px var(--accent); text-underline-offset: 2px; }
  @media (max-width: 719px) {
    .head { padding: 4px 14px; }
    h1 { font-size: 24px; line-height: 30px; }
    .scroll { padding: 4px 12px 24px; }
  }
</style>
