<script lang="ts">
  // The one key "View" in System layout: rows or columns, the names, the charts
  // and the way to the filter. What is not as it comes is said on the key, so
  // that nobody has to open it to see why bodies or bars are missing. All of it
  // is this browser's own choice.
  import { tick } from 'svelte';
  import { Columns3, Rows3 } from '@lucide/svelte';
  import {
    planCharts,
    planShowNames,
    planTiling,
  } from '$lib/persistence/stores';
  import {
    isPlanChartChoice,
    PLAN_CHART_CHOICES,
  } from './economy-presentation';

  let {
    id,
    rows,
    filterId,
    filterOpen,
    filterCount,
    onfilter,
  }: {
    /** The key's own id, for the focus to come back to. */
    id: string;
    /** Whether the bodies can be laid out in rows or columns: not on a line. */
    rows: boolean;
    filterId: string;
    filterOpen: boolean;
    /** How many of the filter's boxes are ticked. */
    filterCount: number;
    /** Opens the filter's boxes, or shuts them. */
    onfilter: () => void;
  } = $props();

  /** How the bodies are laid out. Where there is no room for a band's builds
   * beside its name, on a phone, the two are the same and there is no choice. */
  const TILINGS = [
    ['rows', 'Rows', 'A band across the page for each planet', Rows3],
    [
      'columns',
      'Columns',
      'A card for each planet, read down each column',
      Columns3,
    ],
  ] as const;
  const tiling = $derived($planTiling.value === 'rows' ? 'rows' : 'columns');
  const charts = $derived(
    isPlanChartChoice($planCharts.value) ? $planCharts.value : 'main',
  );
  const names = $derived($planShowNames.value !== 'no');
  const marks = $derived(
    [
      filterCount > 0 &&
        `${filterCount} ${filterCount === 1 ? 'filter' : 'filters'}`,
      charts !== 'main' &&
        `Charts: ${PLAN_CHART_CHOICES.find((one) => one.value === charts)?.label}`,
      !names && 'No names',
    ].filter((mark) => mark !== false),
  );

  let open = $state(false);
  let whole = $state<HTMLElement>();
  let key = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();

  $effect(() => {
    if (!open) return;
    // Low on the screen the page scrolls just enough to show all of it.
    void tick().then(() => menu?.scrollIntoView?.({ block: 'nearest' }));
    const elsewhere = (event: Event): void => {
      if (!(event.target instanceof Node) || !whole?.contains(event.target))
        open = false;
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Only the menu shuts, not a side panel that is open beside it.
      event.stopPropagation();
      open = false;
      key?.focus();
    };
    window.addEventListener('pointerdown', elsewhere, true);
    window.addEventListener('focusin', elsewhere, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', elsewhere, true);
      window.removeEventListener('focusin', elsewhere, true);
      window.removeEventListener('keydown', escape, true);
    };
  });
</script>

<div class="view" bind:this={whole}>
  <button
    type="button"
    {id}
    class="view-key"
    class:marked={marks.length > 0}
    aria-expanded={open}
    aria-controls={open ? `${id}-menu` : undefined}
    title="Rows or columns, names, charts and the filter"
    bind:this={key}
    onclick={() => (open = !open)}
    data-plan-view-key
    >View{#each marks as mark (mark)}<span class="plan-sr-only">,</span>
      <span class="mark">{mark}</span>{/each}</button
  >
  {#if open}
    <!-- A press on its words gives the focus to the nearest thing around them that
         can have it. That is the menu itself: the page would mean elsewhere. -->
    <div
      id={`${id}-menu`}
      class="menu"
      role="group"
      aria-label="View"
      tabindex="-1"
      bind:this={menu}
      data-plan-view-menu
    >
      {#if rows}<div
          class="tiling kit-switch-row"
          role="group"
          aria-label="Lay the bodies out in"
          data-tiling-switch
        >
          {#each TILINGS as [value, label, title, Icon] (value)}<button
              type="button"
              aria-pressed={tiling === value}
              {title}
              onclick={() => planTiling.set(value)}
              ><Icon size={15} aria-hidden="true" />{label}</button
            >{/each}
        </div>{/if}
      <label
        ><input
          type="checkbox"
          checked={names}
          onchange={(event) =>
            planShowNames.set(event.currentTarget.checked ? 'yes' : 'no')}
        /> Show names</label
      >
      <label
        >Charts:
        <select
          value={charts}
          title="What the thin bar under a port shows"
          onchange={(event) => planCharts.set(event.currentTarget.value)}
        >
          {#each PLAN_CHART_CHOICES as choice (choice.value)}
            <option value={choice.value}>{choice.label}</option>
          {/each}
        </select></label
      >
      <button
        type="button"
        class="filter-toggle"
        aria-expanded={filterOpen}
        aria-controls={filterOpen ? filterId : undefined}
        title="Show only some bodies, by their features or their builds"
        onclick={() => {
          open = false;
          onfilter();
        }}
        >Filter bodies{#if filterCount}<span class="plan-sr-only">,</span>
          <span class="mark">{filterCount} on</span>{/if}</button
      >
    </div>
  {/if}
</div>

<style>
  .view {
    position: relative;
  }
  /* Both hold words kept for screen readers, which are placed out of the flow:
     from here, and not from a box far outside the row, which let them widen
     the page on a phone. */
  :global(.plan-workspace) .view-key,
  :global(.plan-workspace) .filter-toggle {
    position: relative;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.4rem;
    min-height: 2.25rem;
    padding: 0.25rem 0.75rem;
    font-size: 0.85rem;
    font-weight: 600;
    text-align: left;
  }
  .view-key::after {
    content: '';
    width: 0.4rem;
    height: 0.4rem;
    margin-left: 0.1rem;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: translateY(-0.15rem) rotate(45deg);
  }
  :global(.plan-workspace) .view-key:is(.marked, [aria-expanded='true']),
  :global(.plan-workspace) .filter-toggle[aria-expanded='true'] {
    border-color: var(--neon);
  }
  .mark {
    padding: 0 0.45rem;
    border-radius: var(--radius-pill);
    background: var(--neon-soft);
    color: var(--neon-hi);
    font-size: 0.75rem;
    line-height: 1.5;
    white-space: nowrap;
  }
  .menu {
    position: absolute;
    z-index: 1;
    top: calc(100% + 0.35rem);
    left: 0;
    display: grid;
    gap: 0.75rem;
    justify-items: start;
    box-sizing: border-box;
    width: max-content;
    min-width: 14rem;
    /* Never taller than the window under the bar and these controls. */
    max-height: calc(
      100dvh - var(--plan-bar-height, 3.25rem) -
        var(--plan-system-controls-height, 2.5rem) - 1.5rem
    );
    overflow-y: auto;
    padding: 0.9rem 1rem;
    border: 1px solid var(--float-line);
    border-radius: var(--radius);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    font-size: 0.85rem;
  }
  .menu > label {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 2.25rem;
  }
  .menu input {
    margin: 0;
    padding: 0;
    accent-color: var(--neon);
  }
  .tiling {
    display: inline-flex;
    gap: 0.15rem;
  }
  :global(.plan-workspace) .tiling button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.25rem;
    padding: 0 0.75rem;
    font-size: 0.85rem;
  }
  @container plan-controls (max-width: 45rem) {
    .tiling {
      display: none;
    }
  }
  /* On a phone it is as wide as the controls, under their first line. */
  @media (max-width: 37.5rem) {
    .view {
      position: static;
    }
    .menu {
      right: 0;
      width: auto;
    }
  }
</style>
