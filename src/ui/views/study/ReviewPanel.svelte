<script lang="ts">
  import { labelInfo } from "../../../core/labels";
  import { daysBetween, intervalLabel, schedule } from "../../../core/study/cards";
  import type { Rating } from "../../../core/study/fsrs";
  import Button from "../../components/Button.svelte";
  import ProgressBar from "../../components/ProgressBar.svelte";
  import type { Study } from "../../study.svelte";
  let { st }: { st: Study } = $props();
  const s = $derived(st.session!);

  const NAMES = ["Tekrar", "Zor", "İyi", "Kolay"] as const;
  /** Next interval per rating, shown under each button. */
  const choices = $derived(st.card
    ? schedule(st.card, st.today).map((n, i) => ({ rating: (i + 1) as Rating, name: NAMES[i], next: intervalLabel(daysBetween(st.today, n.due)) }))
    : []);

  const typing = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

  // Space/Enter reveal, 1–4 rate. Focused buttons keep their own Space/Enter.
  function onkeydown(e: KeyboardEvent) {
    if (!st.card || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (!s.revealed && (e.key === " " || e.key === "Enter")) {
      if (e.target instanceof HTMLElement && e.target.closest("button, a")) return;
      e.preventDefault();
      st.reveal();
    } else if (s.revealed && /^[1-4]$/.test(e.key)) {
      e.preventDefault();
      void st.answer(Number(e.key) as Rating);
    }
  }
</script>

<svelte:window {onkeydown} />

<section class="panel" aria-label="Tekrar oturumu">
  {#if st.card}
    {@const c = st.card}
    <div class="meta">
      <span class="dot" style:background={labelInfo(c.label).color}></span>
      {labelInfo(c.label).name} · {st.docTitle(c.documentId)} · s. {c.page} · Kutu {c.box}
      <span class="spacer"></span>{s.index + 1} / {s.queue.length}
    </div>
    <ProgressBar value={s.index} max={s.queue.length} />
    <p class="front">{c.front}</p>
    {#if s.revealed}
      <p class="back">{c.back}</p>
      <div class="rate" role="group" aria-label="Ne kadar iyi hatırladın? (1–4)">
        {#each choices as o (o.rating)}
          <Button variant={o.rating === 3 ? "primary" : "default"} onclick={() => st.answer(o.rating)}>
            <span class="choice"><span>{o.name}</span> <small>{o.next}</small></span>
          </Button>
        {/each}
      </div>
    {:else}
      <div class="row"><Button variant="primary" onclick={() => st.reveal()}>Cevabı göster</Button></div>
      <p class="hint muted">Boşluk: cevabı göster · 1–4: değerlendir</p>
    {/if}
  {:else}
    <p class="front">Oturum bitti</p>
    <p class="muted">{s.right} / {s.queue.length} kartı hatırladın. "Tekrar" dediklerin yarın yeniden gelecek.</p>
  {/if}
  <div class="row end"><Button variant="ghost" onclick={() => st.endReview()}>Bitir</Button></div>
</section>

<style>
  .panel { display: grid; gap: 12px; }
  .meta { display: flex; align-items: center; gap: 8px; color: var(--text-2); font-size: 13px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
  .spacer { flex: 1; }
  .front { font-size: 18px; font-weight: 600; margin: 8px 0 0; white-space: pre-wrap; }
  .back { margin: 0; padding: 12px; border-radius: var(--radius-sm); background: var(--surface-2); white-space: pre-wrap; }
  .muted { color: var(--text-2); margin: 0; }
  .hint { font-size: 12px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .end { justify-content: flex-end; }
  .rate { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  .rate :global(.btn) { justify-content: center; padding: 8px 6px; min-height: 52px; }
  .choice { display: grid; justify-items: center; gap: 4px; }
  .choice small { font-weight: 500; font-size: 12px; opacity: 0.8; font-variant-numeric: tabular-nums; }
  @media (max-width: 420px) { .rate { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (pointer: coarse) { .hint { display: none; } }
</style>
