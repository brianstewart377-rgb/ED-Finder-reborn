<script lang="ts">
  // One faction: its name, its share as a bar and a figure, and its states.
  // In full it also has the line it is drawn with in the chart. Where there is
  // room that is all on one line; in a narrow place the bar goes under the name.
  import Badge from '$lib/components/kit/Badge.svelte';
  import type { SystemFaction } from '$lib/api/client';
  import { governmentInGame } from '$lib/domain/game-words';
  import { percent, type Chip } from './factions';
  import StateChips from './StateChips.svelte';

  let {
    faction,
    max,
    kind = 'other',
    chips = [],
    full = false,
    followed = false,
  }: {
    faction: SystemFaction;
    /** The share that fills the bar. */
    max: number;
    /** The one in control, the strongest other, or neither. */
    kind?: 'control' | 'next' | 'other';
    chips?: readonly Chip[];
    /** With its line in the chart, its government and allegiance, and whether it
     * is in control. */
    full?: boolean;
    /** The member follows it. */
    followed?: boolean;
  } = $props();

  const share = $derived(
    max > 0 ? Math.min(1, (faction.influence ?? 0) / max) : 0,
  );
  const about = $derived(
    [governmentInGame(faction.government), faction.allegiance]
      .filter(Boolean)
      .join(' · '),
  );
</script>

<div class={['faction-bar', kind, { full }]} style:--v={share}>
  {#if full}<b class="key" aria-hidden="true"></b>{/if}
  <div class="who">
    <span class="name">{faction.name}</span>
    {#if full && faction.controlling}<Badge tone="good">In control</Badge>{/if}
    {#if followed}<Badge>You follow it</Badge>{/if}
    {#if full && about}<small>{about}</small>{/if}
  </div>
  <i aria-hidden="true"><b></b></i>
  <strong>{percent(faction.influence)}</strong>
  {#if chips.length > 0}<div class="chips"><StateChips {chips} /></div>{/if}
</div>

<style>
  .faction-bar {
    --fill: var(--line-strong);
    --stroke: solid;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'who share' 'bar bar' 'chips chips';
    align-items: center;
    gap: 0.3rem 0.6rem;
  }
  .full {
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas: 'key who share' '. bar bar' '. chips chips';
  }
  .control {
    --fill: var(--bar-face);
    --line-colour: var(--accent);
  }
  .next {
    --fill: var(--bar-cool-face);
    --line-colour: var(--cool);
    --stroke: dashed;
  }
  .key {
    grid-area: key;
    width: 1.1rem;
    border-top: 3px var(--stroke) var(--line-colour, var(--line-strong));
  }
  .who {
    grid-area: who;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.1rem 0.6rem;
    min-width: 0;
  }
  .name {
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  small {
    flex-basis: 100%;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  i {
    grid-area: bar;
    display: block;
    height: 0.55rem;
    overflow: hidden;
    border-radius: var(--bar-radius);
    background: var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  i b {
    display: block;
    height: 100%;
    background: var(--fill);
    transform: scaleX(var(--v));
    transform-origin: 0 0;
    transition: transform 0.45s var(--ease);
  }
  strong {
    grid-area: share;
    font-family: var(--font-hud);
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .chips {
    grid-area: chips;
  }
  @container (min-width: 46rem) {
    .full {
      grid-template-columns:
        auto minmax(13rem, 1.1fr) minmax(8rem, 1fr)
        4rem minmax(9rem, 0.9fr);
      grid-template-areas: 'key who bar share chips';
    }
  }
  @media (prefers-reduced-motion: reduce) {
    i b {
      transition: none;
    }
  }
</style>
