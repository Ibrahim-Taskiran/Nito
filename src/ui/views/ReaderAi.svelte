<script lang="ts">
  import { RotateCcw, X } from "@lucide/svelte";
  import { onMount } from "svelte";
  import type { Hit } from "../../core/ai/bm25";
  import { resolveCitation } from "../../core/ai/prompts";
  import Button from "../components/Button.svelte";
  import IconButton from "../components/IconButton.svelte";
  import { Ai } from "../ai.svelte";
  import type { Reader } from "../reader.svelte";
  import AiAnswer from "./AiAnswer.svelte";

  /** AI chat beside the PDF: questions about this document only. Desktop only (needs platform.ai). */
  let { reader, onjump, onclose }: { reader: Reader; onjump: (page: number) => void; onclose: () => void } = $props();

  // svelte-ignore state_referenced_locally
  const ai = Ai.for(reader.lib);
  // svelte-ignore state_referenced_locally
  const doc = reader.doc;
  let question = $state("");
  let note = $state<string | null>(null);
  let log: HTMLDivElement | undefined = $state();
  const turns = $derived(ai.docChatId === doc.id ? ai.docTurns : []);
  const ready = $derived(ai.status === "ready" && ai.canAnswer);
  const waiting = $derived(ai.status === "checking" || ai.status === "starting");

  onMount(() => void ai.init());

  $effect(() => {
    void turns.at(-1)?.content;
    if (log) log.scrollTop = log.scrollHeight;
  });

  async function send(e: SubmitEvent) {
    e.preventDefault();
    const q = question;
    question = "";
    note = null;
    await ai.askDoc(doc, q);
  }

  function cite(page: number, hits: Hit[] = [], title?: string) {
    if (page <= (reader.pdf?.numPages ?? 0) && resolveCitation(page, hits, title)) onjump(page);
    else note = `s. ${page} verilen kaynaklarda yok; model uydurmuş olabilir.`;
  }

  async function play(at: number, label: string, hits?: Hit[]) {
    note = (await ai.playTranscript(at, hits)) ? null : `${label}: bu ana ait ses kaydı bulunamadı.`;
  }

  function openSetup() {
    reader.lib.section = "ai";
    void reader.lib.close();
  }
</script>

<aside class="ask-ai" aria-label="Yapay zekâya sor">
  <header>
    <h2>Yapay zekâya sor</h2>
    {#if turns.length && !ai.busy}
      <IconButton label="Sohbeti temizle" onclick={() => ai.resetDocChat(doc.id)}><RotateCcw size={16} /></IconButton>
    {/if}
    <IconButton label="Yapay zekâ panelini kapat" onclick={onclose}><X size={18} /></IconButton>
  </header>

  {#if waiting}
    <p class="msg" role="status">Yapay zekâ hazırlanıyor…</p>
  {:else if !ready}
    <div class="msg">
      <p>Yapay zekâ henüz kurulu değil ya da çalışmıyor.</p>
      <Button variant="primary" onclick={openSetup}>Yapay zekâ ayarlarına git</Button>
    </div>
  {:else}
    <div class="log" bind:this={log}>
      {#each turns as t, i (i)}
        <div class="turn {t.role}">
          {#if t.role === "assistant"}
            {#if t.content}
              <AiAnswer text={t.content} oncite={(p, title) => cite(p, t.hits, title)} onplay={(at, label) => play(at, label, t.hits)} />
            {:else}<span class="phase">{ai.phase || "…"}</span>{/if}
            {#if t.hits && !t.hits.length && t.content}<p class="phase">Bu soruyla eşleşen kaynak bulunamadı.</p>{/if}
          {:else}{t.content}{/if}
        </div>
      {:else}
        <p class="msg">“{doc.title}” hakkında soru sor. Yanıt bu PDF'in sayfalarına, vurgularına ve notlarına dayanır; [s. N] bağlantısı o sayfaya götürür.</p>
      {/each}
      {#if note}<p class="phase">{note}</p>{/if}
      {#if ai.error}<p class="error" role="alert">{ai.error}</p>{/if}
    </div>
    {#if ai.playing}
      <div class="playing" role="status">
        <span>Dinleniyor: {ai.playing.label}</span>
        <Button onclick={() => ai.stopPlaying()}>Durdur</Button>
      </div>
    {/if}
    <form class="ask" onsubmit={send}>
      <input bind:value={question} placeholder="Sorunu yaz…" aria-label="Soru" disabled={!!ai.busy} />
      {#if ai.busy === "chat"}
        <Button onclick={() => ai.stop()}>Durdur</Button>
      {:else}
        <Button variant="primary" disabled={!!ai.busy || !question.trim()}>Sor</Button>
      {/if}
    </form>
  {/if}
</aside>

<style>
  .ask-ai {
    width: 340px; flex: none; display: flex; flex-direction: column; min-height: 0; background: var(--surface);
    border-left: 1px solid var(--border);
  }
  header { display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-bottom: 1px solid var(--border); }
  h2 { flex: 1; margin: 0 4px; font-size: 13px; font-weight: 600; white-space: nowrap; }
  .msg { color: var(--text-2); margin: 0; padding: 12px; font-size: 14px; display: grid; gap: 10px; justify-items: start; }
  .msg p { margin: 0; }
  .log { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 12px; background: var(--surface-2); }
  .turn { white-space: pre-wrap; line-height: 1.5; padding: 10px 12px; border-radius: var(--radius); font-size: 14px; overflow-wrap: anywhere; }
  .turn.user { align-self: flex-end; max-width: 88%; background: var(--accent-strong); color: var(--on-accent); border-bottom-right-radius: 4px; }
  .turn.assistant { background: var(--surface); border-bottom-left-radius: 4px; }
  .phase { color: var(--text-2); margin: 0; font-size: 13px; }
  .error { color: var(--danger); margin: 0; font-size: 13px; }
  .playing { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 8px 4px 12px; background: var(--accent-soft); font-size: 13px; }
  .ask { display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--border); }
  .ask input {
    flex: 1; min-width: 0; min-height: var(--hit); padding: 0 10px; border: 1px solid var(--border); border-radius: var(--radius-sm);
    background: var(--surface); color: var(--text);
  }
  /* Phones: a bottom sheet over the reader, like the other panes. */
  @media (max-width: 699px) {
    .ask-ai {
      position: fixed; left: 0; right: 0; bottom: 0; width: auto; height: 60vh; z-index: 25; border-left: 0;
      border-top: 1px solid var(--border); border-radius: 12px 12px 0 0; box-shadow: 0 -8px 28px rgb(0 0 0 / 0.16);
    }
  }
</style>
