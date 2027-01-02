<script lang="ts">
  // One of Find's results: the best one large, with its score, and the others
  // as cards to compare. The whole card opens "Why here?", which has its own
  // key too, for the keyboard and for the eye.
  import { Columns3, MapPin } from '@lucide/svelte';
  import type {
    EconomyFindContext,
    EconomySystem,
    SystemNote,
  } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import type { ClaimLine } from '$lib/features/claims/can-claim';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import NoteMark from '$lib/features/notes/NoteMark.svelte';
  import EconomySummary from './EconomySummary.svelte';
  import FigureRow from './FigureRow.svelte';
  import { dialsOf, factsOf, SLOTS, type PageFigures } from './result-figures';
  import { starClassLabel } from './star-label';
  import StrengthBar from './StrengthBar.svelte';
  import SystemTile from './SystemTile.svelte';

  let {
    system,
    context,
    page,
    number,
    best,
    picked,
    been = null,
    counted = null,
    claim,
    note,
    compared,
    compareFull,
    systemHref,
    mapHref,
    onopen,
    onsystem,
    onmap,
    oncompare,
  }: {
    system: EconomySystem;
    context: EconomyFindContext;
    /** What the page's results are set against. */
    page: PageFigures;
    /** Its place in the whole list. */
    number: number;
    /** The first on the page. */
    best: boolean;
    picked: boolean;
    /** What the member's journals say of it, in full, where they do. */
    been?: string | null;
    /** What the slots the member counted there make of it, where that is
     * something else. */
    counted?: string | null;
    /** Whether it can be claimed; null while that is on its way. */
    claim: ClaimLine | null;
    /** The member's own bookmark or note on it. */
    note?: SystemNote;
    /** It stands in Compare. */
    compared: boolean;
    /** Compare has room for no more. */
    compareFull: boolean;
    systemHref: string;
    /** None where its place is not known. */
    mapHref: string | null;
    onopen: (event: MouseEvent) => void;
    onsystem: (event: MouseEvent) => void;
    onmap: (event: MouseEvent) => void;
    /** Into Compare, or out of it. */
    oncompare: () => void;
  } = $props();

  const name = $derived(system.name ?? `System ${system.id64}`);
  // On a small card the ball says that it is a star.
  const starWords = $derived(
    best
      ? starClassLabel(system.main_star_type ?? '')
      : (system.main_star_type ?? '').replace(/ star$/iu, ''),
  );
  const dials = $derived(dialsOf(system, context, page, best));
  const only = $derived(
    system.card?.picks.length === 1 && system.card.picks[0].numbers.length === 1
      ? system.card.picks[0].numbers[0]
      : null,
  );
  // What the gauge says is not said again beside it.
  const facts = $derived(factsOf(system, dials[0]?.label === SLOTS));
</script>

{#snippet mine()}
  {#if counted}<p class="counted" data-by-my-counts>
      With your counts: {counted}.
    </p>{/if}
{/snippet}

<li
  class="economy-result"
  class:best
  class:selected={picked}
  data-system-result={system.id64}
>
  <SystemTile
    {name}
    star={system.main_star_type}
    {best}
    {picked}
    {number}
    level={best || context.order === 'nearest' ? 2 : 3}
    class="result-tile"
  >
    {#snippet under()}
      <span class="where">
        {#if starWords}<span>{starWords}</span>{/if}
        {#if system.distance != null}
          <span class="distance">{`${system.distance.toFixed(2)} ly`}</span>
        {/if}
        {#if been}
          <span data-been-here title={been}
            ><Badge tone="quiet">You've been here</Badge></span
          >
        {/if}
        <NoteMark {note} />
      </span>
    {/snippet}
    {#snippet dial()}
      {#each dials as one (one.label)}
        <div class:pair={dials.length > 1}>
          <Gauge
            value={one.value}
            max={one.max}
            text={one.text}
            label={one.label}
          />
        </div>
      {/each}
    {/snippet}
    {#if best}
      <div class="marks">
        <CanClaim line={claim} {name} whole />
      </div>
      <EconomySummary {system} {context} explain />
      {@render mine()}
      {#if only}<div class="blocks"><StrengthBar numbers={only} /></div>{/if}
      <FigureRow figures={facts} />
    {:else}
      <div class="stack">
        <div class="marks">
          <CanClaim line={claim} {name} />
        </div>
        <div class="screen">
          <EconomySummary {system} {context} />
          {@render mine()}
          <dl class="facts">
            {#each facts as fact (fact.label)}
              <div class:care={fact.care}>
                <dt>{fact.label}</dt>
                <dd>{fact.text}</dd>
              </div>
            {/each}
          </dl>
        </div>
      </div>
    {/if}
    {#snippet actions()}
      <Key
        kind={best ? 'main' : 'quiet'}
        class="result-select"
        aria-label={`${name}: Why here?`}
        aria-haspopup="dialog"
        aria-pressed={picked}
        data-result-select
        onclick={onopen}>Why here?</Key
      >
      <Key
        href={systemHref}
        class="over"
        aria-label={`System page: ${name}`}
        onclick={onsystem}>System page</Key
      >
      {#if mapHref}
        <Key
          href={mapHref}
          class="over"
          aria-label={`Show on map: ${name}`}
          data-result-map-open
          onclick={onmap}
        >
          {#snippet icon()}<MapPin aria-hidden="true" size={15} />{/snippet}
          {best ? 'Show on map' : 'Map'}
        </Key>
      {/if}
      <Key
        class={['over', 'compare', { sign: !best }]}
        aria-label={`${compared ? 'Comparing' : 'Compare'} ${name}`}
        aria-pressed={compared}
        title={best
          ? undefined
          : compared
            ? 'Take it out of Compare'
            : 'Compare'}
        disabled={compareFull && !compared}
        data-result-compare
        onclick={oncompare}
      >
        {#snippet icon()}<Columns3 aria-hidden="true" size={15} />{/snippet}
        {#if best}{compared ? 'Comparing' : 'Compare'}{/if}
      </Key>
    {/snippet}
  </SystemTile>
</li>

<style>
  .where {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.1rem 0.6rem;
  }
  .distance {
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .marks {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.5rem;
  }
  /* In a narrow card, whether it can be claimed is mostly two rows of words. They
     have that room before the answer is there: the systems below would sink as it
     comes. */
  .best .marks {
    container: claim-line / inline-size;
  }
  @container claim-line (max-width: 31rem) {
    .best .marks > :global(.can-claim > .pill) {
      min-height: calc(2.49rem + 3px);
    }
  }
  @container found-tile (max-width: 24.4rem) {
    .stack .marks {
      flex-direction: column;
      align-items: flex-start;
    }
  }
  .stack {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 0.5rem;
    min-width: 0;
    height: 100%;
  }
  .blocks {
    display: grid;
    gap: 0.35rem;
  }
  /* On a phone the whole of the first system is on the first screen: these are in
     "Why here?" too. */
  @container found (max-width: 40rem) {
    .blocks {
      display: none;
    }
  }
  .counted {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.45;
  }
  .pair {
    --gauge-size: 4.4rem;
  }
  .best .pair {
    --gauge-size: 9rem;
  }
  @container found (max-width: 60rem) {
    .best .pair {
      --gauge-size: 6.4rem;
    }
  }
  @container found (max-width: 40rem) {
    .best .pair {
      --gauge-size: 4.1rem;
    }
  }
  .screen {
    display: grid;
    align-content: start;
    gap: 0.35rem;
    padding: 0.55rem 0.7rem 0.65rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  .facts {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    font-size: 0.85rem;
  }
  .facts > div {
    display: flex;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .facts dt {
    color: var(--text-muted);
  }
  .facts dd {
    margin: 0;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .facts .care :is(dt, dd) {
    color: var(--warn);
  }
  /* The whole card presses "Why here?"; what else is on it stays its own. */
  .economy-result :global(.result-tile) {
    cursor: pointer;
  }
  /* A key that moved would take the area below with it, so this one stays. It
     has to outweigh the main key's own lift. */
  .economy-result :global(.result-tile .acts .result-select) {
    transform: none;
  }
  .economy-result :global(.result-select::after) {
    content: '';
    position: absolute;
    z-index: 0;
    inset: 0;
  }
  .economy-result
    :global(
      :is(
        .over,
        .copy-text,
        [data-been-here],
        .note-mark,
        .can-claim,
        .term-word
      )
    ) {
    position: relative;
    z-index: 1;
  }
  .economy-result :global(.acts .compare.sign) {
    flex: none;
    width: 2.25rem;
    padding: 0;
  }
  .economy-result :global(.kit-tile:has(.result-select:hover)) {
    border-color: var(--key-line-lit);
    box-shadow: var(--shadow-tile), var(--line-glow);
  }
</style>
