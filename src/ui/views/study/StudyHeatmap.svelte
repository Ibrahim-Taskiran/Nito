<script lang="ts">
  import { Flame } from "@lucide/svelte";
  import { onMount } from "svelte";
  import { isoDay } from "../../../core/study/cards";
  import { StudyRepo } from "../../../core/study/studyRepo";
  import { cellText, summariseStreak, type HeatCell, type StreakSummary } from "../../../core/study/streak";
  import type { Library } from "../../library.svelte";

  let { lib }: { lib: Library } = $props();
  const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
  const ROWS = ["Pzt", "", "Çar", "", "Cum", "", "Paz"];
  let s = $state.raw<StreakSummary | null>(null);
  /** Tapped cell: its text shows under the grid, so touch screens get the tooltip too. */
  let picked = $state<HeatCell | null>(null);

  onMount(async () => {
    // lib never changes for the app lifetime.
    // svelte-ignore state_referenced_locally
    const act = await new StudyRepo(lib.platform.db).activity();
    s = summariseStreak(act.studyMs, act.reviewDays, isoDay(new Date()));
  });

  /** Month name above the first column that starts a new month. */
  const monthAt = (col: (HeatCell | null)[], i: number, all: (HeatCell | null)[][]): string => {
    const m = Number((col[0]?.day ?? "0-0").split("-")[1]);
    const prev = i ? Number((all[i - 1][0]?.day ?? "0-0").split("-")[1]) : -1;
    return m && m !== prev ? MONTHS[m - 1] : "";
  };
</script>

<section class="n-card pad" aria-labelledby="h-heat">
  <div class="head">
    <h2 id="h-heat"><Flame size={20} aria-hidden="true" /> Çalışma serisi</h2>
    {#if s}
      <span class="n-badge" data-testid="streak-current">{s.current} günlük seri</span>
      <span class="muted">En uzun: {s.longest} gün</span>
    {/if}
  </div>
  {#if s}
    <div class="scroll" tabindex="-1">
      <div class="grid" role="group" aria-label="Son 16 haftanın çalışma haritası">
        <div class="labels" aria-hidden="true">
          <span class="corner"></span>
          {#each ROWS as r, i (i)}<span>{r}</span>{/each}
        </div>
        {#each s.weeks as col, i (i)}
          <div class="col">
            <span class="month" aria-hidden="true">{monthAt(col, i, s.weeks)}</span>
            {#each col as c, j (j)}
              {#if c}
                <button class="cell l{c.level}" class:picked={picked?.day === c.day} title={cellText(c)} aria-label={cellText(c)}
                  onclick={() => (picked = c)}></button>
              {:else}
                <span class="cell none" aria-hidden="true"></span>
              {/if}
            {/each}
          </div>
        {/each}
      </div>
    </div>
    <p class="muted info" role="status">{picked ? cellText(picked) : "Bir güne dokun, ayrıntısı burada görünsün."}</p>
  {/if}
</section>

<style>
  .pad { padding: 22px; min-width: 0; display: grid; gap: 12px; }
  .head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  h2 { font-size: 18px; line-height: 26px; font-weight: 700; margin: 0; display: flex; align-items: center; gap: 10px; flex: 1; }
  h2 :global(svg) { color: var(--text-2); }
  .muted { color: var(--text-2); font-size: 13px; margin: 0; }
  .scroll { overflow-x: auto; padding-bottom: 4px; }
  .grid { display: flex; gap: 4px; width: max-content; }
  .labels, .col { display: grid; grid-template-rows: 16px repeat(7, 20px); gap: 4px; }
  .labels span { font-size: 11px; line-height: 20px; color: var(--text-2); padding-right: 4px; }
  .labels .corner { line-height: 16px; }
  .month { font-size: 11px; line-height: 16px; color: var(--text-2); white-space: nowrap; overflow: visible; }
  .cell { width: 20px; height: 20px; border: 0; border-radius: 5px; padding: 0; background: var(--surface-3); position: relative; }
  button.cell { cursor: pointer; }
  /* The visible square is 20 px; the touch area grows to 28 px without changing the layout. */
  button.cell::after { content: ""; position: absolute; inset: -4px; }
  .cell.none { background: transparent; }
  .l1 { background: color-mix(in srgb, var(--accent) 28%, var(--surface-3)); }
  .l2 { background: color-mix(in srgb, var(--accent) 52%, var(--surface-3)); }
  .l3 { background: color-mix(in srgb, var(--accent) 76%, var(--surface-3)); }
  .l4 { background: var(--accent-strong); }
  .cell.picked { outline: 2px solid var(--text); outline-offset: 1px; }
</style>
