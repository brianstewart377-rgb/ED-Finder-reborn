<script lang="ts">
  // The system as planets on a line, from its star outwards. Over each body
  // are its builds in orbit, under it the ones on its ground, and under those
  // its moons with theirs. What stands on the line is one family each
  // (families.ts); where the line runs out of room it goes on in the row
  // below, and on a phone it is one row that scrolls sideways in its own box.
  import type { Snippet } from 'svelte';
  import type { BodyLook } from './body-colours';
  import { drawnSize, type BodyRow, type Family } from './families';
  import type { PlannerSite } from './model';
  import Planet from './Planet.svelte';

  let {
    families,
    sites,
    selected,
    shortName,
    look,
    onopen,
    features,
    controls,
    tiles,
  }: {
    families: Family[];
    sites: PlannerSite[];
    selected: string | null;
    shortName: (row: BodyRow) => string;
    look: (row: BodyRow) => BodyLook;
    /** A body was pressed: its card opens. */
    onopen: (ref: string) => void;
    /** The marks of what a body is: landable, an atmosphere. */
    features: Snippet<[BodyRow]>;
    /** Its slots and the "+" that adds a build. */
    controls: Snippet<[BodyRow]>;
    /** Builds as a list with a name for a screen reader. */
    tiles: Snippet<[PlannerSite[], string]>;
  } = $props();

  function on(row: BodyRow, kind?: PlannerSite['slot_kind']): PlannerSite[] {
    return sites.filter(
      (site) =>
        site.body_ref === row.body_ref && (!kind || site.slot_kind === kind),
    );
  }
  /** How many lines hang under a body: with many, it takes two places on the
   * line and hangs them side by side, so that one planet with six moons does
   * not make the whole row as deep. */
  function depth(family: Family): number {
    return family.moons.reduce(
      (sum, moon) => sum + 1 + on(moon).length,
      on(family.head, 'surface').length,
    );
  }
</script>

{#snippet name(row: BodyRow)}
  <button
    type="button"
    class="body-name"
    title={`${row.name}, ${look(row).words}`}
    aria-pressed={selected === row.body_ref}
    onclick={() => onopen(row.body_ref)}>{shortName(row)}</button
  >
  <span class="plan-sr-only">{look(row).words}</span>
{/snippet}

<div class="line-scroll" data-plan-line>
  <ol class="line" aria-label="The system on a line, from its star outwards">
    {#each families as family (family.head.body_ref)}
      {@const head = family.head}
      {@const words = look(head)}
      {@const orbital = on(head, 'orbital')}
      {@const surface = on(head, 'surface')}
      <!-- From the top down, as it is read: in orbit, the body, then its name
           with what is on its ground and its moons. -->
      <li
        class="hang"
        class:broad={depth(family) > 6}
        class:selected={selected === head.body_ref}
        data-plan-body={head.body_ref}
      >
        <div class="over">
          {#if orbital.length}{@render tiles(
              orbital,
              `on ${shortName(head)}`,
            )}{/if}
        </div>
        <!-- The same as pressing the name under it, and larger; the name is the
             one the keyboard and a screen reader have. -->
        <button
          type="button"
          class="orb"
          tabindex="-1"
          aria-hidden="true"
          title={`${head.name}, ${words.words}`}
          onclick={() => onopen(head.body_ref)}
          ><Planet
            look={words}
            size={words.star
              ? 104
              : words.belt
                ? 44
                : drawnSize(head.radius_km, 30, 92)}
            ringed={head.has_rings}
            named={false}
            class="body-disc"
          /></button
        >
        <div class="foot">
          <div class="plate">
            {@render name(head)}
            {@render features(head)}
            {@render controls(head)}
          </div>
          {#if surface.length}{@render tiles(
              surface,
              `on ${shortName(head)}`,
            )}{/if}
          {#if family.moons.length}
            <ul class="line-moons" aria-label={`Moons of ${shortName(head)}`}>
              {#each family.moons as moon (moon.body_ref)}
                {@const here = on(moon)}
                <li
                  class="line-moon"
                  class:selected={selected === moon.body_ref}
                  style:--under={Math.min(moon.under - 1, 3)}
                  data-plan-body={moon.body_ref}
                >
                  <div class="plate">
                    <Planet
                      look={look(moon)}
                      size={drawnSize(moon.radius_km, 13, 34)}
                      ringed={moon.has_rings}
                      named={false}
                      class="body-disc"
                    />
                    {@render name(moon)}
                    {@render features(moon)}
                    {@render controls(moon)}
                  </div>
                  {#if here.length}{@render tiles(
                      here,
                      `on ${shortName(moon)}`,
                    )}{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      </li>
    {/each}
  </ol>
</div>

<style>
  .line-scroll {
    container: plan-line / inline-size;
  }
  /* Three rows for each row of bodies: what is in orbit, standing on the line;
     the bodies on it; and what hangs under them. Every body in a row shares
     the three, so the line is one line. */
  .line {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hang {
    /* Words kept for a screen reader are placed from here, so that they
       scroll with the line and do not widen the page. */
    position: relative;
    display: grid;
    grid-row: span 3;
    grid-template-rows: subgrid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
  }
  /* A body with much under it takes two places, and hangs it side by side. */
  .hang.broad {
    grid-column: span 2;
  }
  .over {
    align-self: end;
    padding: 0.75rem 0.3rem 0;
  }
  .orb {
    position: relative;
    display: grid;
    place-items: center;
    height: 6.9rem;
  }
  :global(.plan-workspace) .orb {
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
  }
  /* The line itself, with the marks of a scale under it. It starts at the
     first star and ends at the last body. */
  .orb::before,
  .orb::after {
    content: '';
    position: absolute;
    right: 0;
    left: 0;
  }
  .orb::before {
    top: calc(50% - 1.5px);
    height: 3px;
    background: var(--rail-face);
    box-shadow: var(--shadow-rail);
  }
  .orb::after {
    top: calc(50% + 3px);
    height: 0.45rem;
    background: repeating-linear-gradient(
      90deg,
      var(--rail-tick) 0 1px,
      transparent 1px 0.6rem
    );
  }
  .hang:first-child .orb::before,
  .hang:first-child .orb::after {
    left: 50%;
  }
  .hang:last-child .orb::before,
  .hang:last-child .orb::after {
    right: 50%;
  }
  .orb > :global(.planet) {
    z-index: 1;
    transition: scale 0.2s var(--ease);
  }
  .orb:hover > :global(.planet) {
    scale: 1.06;
  }
  .orb:active > :global(.planet) {
    scale: 0.97;
  }
  .foot {
    padding: 0 0.3rem 1.5rem;
  }
  .hang.broad .foot {
    columns: 2;
    column-gap: 0.9rem;
  }
  .hang.broad .foot > .plate {
    column-span: all;
  }
  /* The name with its marks, its slots under them, and the "+" at the right of
     both. */
  .plate {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 0.3rem;
    min-width: 0;
    padding-bottom: 0.3rem;
  }
  .plate > :global(.planet) {
    grid-row: 1 / 3;
    grid-column: 1;
  }
  .plate > .body-name {
    grid-column: 2;
  }
  .plate :global(.body-features) {
    grid-column: 3;
  }
  .plate :global([data-body-controls]) {
    display: contents;
  }
  .plate :global(.body-slots) {
    grid-row: 2;
    grid-column: 2 / 4;
  }
  .plate :global(.add-build) {
    grid-row: 1 / 3;
    grid-column: 4;
  }
  /* A moon has less room: its slots have the whole row under its name. */
  .line-moon > .plate {
    column-gap: 0.15rem;
  }
  .line-moon > .plate :global(.body-features) {
    gap: 0.15rem;
  }
  .line-moon > .plate :global(.body-slots) {
    grid-column: 2 / -1;
  }
  .line-moon > .plate :global(.add-build) {
    grid-row: 1;
  }
  .plate :global(.slot-box) {
    min-width: 0;
    min-height: 1.5rem;
    padding-inline: 0.1rem 0.2rem;
  }
  :global(.plan-workspace) .body-name {
    padding: 0.05rem 0.15rem;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.1;
    white-space: nowrap;
  }
  :global(.plan-workspace) .line-moon .body-name {
    font-size: 1rem;
  }
  :global(.plan-workspace) .body-name:is(:hover, :focus-visible) {
    color: var(--heading);
  }
  .line-moon.selected > .plate .body-name,
  .hang.selected > .foot > .plate .body-name {
    color: var(--heading);
    text-decoration: underline 2px;
    text-underline-offset: 0.2em;
  }
  .line-moons {
    margin: 0.3rem 0 0;
    padding: 0;
    list-style: none;
  }
  /* Each moon hangs from its planet by a thread; a moon of a moon hangs a step
     further in. */
  .line-moon {
    position: relative;
    margin-left: calc(var(--under) * 0.7rem);
    padding: 0 0 0.35rem 0.6rem;
    border-left: 1.5px solid var(--line-strong);
    break-inside: avoid;
  }
  .line-moon::before {
    content: '';
    position: absolute;
    top: 1.05rem;
    left: 0;
    width: 0.45rem;
    border-top: 1.5px solid var(--line-strong);
  }
  /* A phone, or the narrow side of an open card: one row that scrolls
     sideways in its own box, rather than a tall pile of short ones. */
  @container plan-line (max-width: 34rem) {
    .line {
      grid-template-rows: auto auto auto;
      grid-template-columns: none;
      grid-auto-columns: 9.75rem;
      grid-auto-flow: column;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scrollbar-width: thin;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .orb > :global(.planet) {
      transition: none;
    }
  }
</style>
