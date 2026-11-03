<script lang="ts">
  import { cleanAnswer, emphasis, parseCitations } from "../../core/ai/prompts";

  /** An AI answer with clickable [s. N] page and [kayıt mm:ss] recording citations. */
  let { text, oncite, onplay }: {
    text: string;
    oncite: (page: number, title?: string) => void;
    onplay?: (at: number, label: string) => void;
  } = $props();
</script>

{#each parseCitations(cleanAnswer(text)) as seg, i (i)}
  {#if "at" in seg}
    {#if onplay}<button class="cite" title="Kaydı buradan dinle" onclick={() => onplay(seg.at, seg.label)}>[{seg.label}]</button>{:else}[{seg.label}]{/if}
  {:else if "page" in seg}
    <button class="cite" title="Sayfayı aç" onclick={() => oncite(seg.page, seg.title)}>[{seg.label}]</button>
  {:else}{#each emphasis(seg.text) as r, j (j)}{#if r.strong}<strong>{r.text}</strong>{:else}{r.text}{/if}{/each}{/if}
{/each}

<style>
  .cite {
    border: 0; background: transparent; color: var(--accent); cursor: pointer; padding: 0 2px; font: inherit; font-weight: 600;
    min-height: 0;
  }
  .cite:hover { text-decoration: underline; }
</style>
