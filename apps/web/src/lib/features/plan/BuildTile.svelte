<script lang="ts">
  // One build as a small plate in the colour of its economy: its name, its
  // step, whether it is in orbit or on the ground, and how it stands. Pressing
  // it opens its card. Finished is filled, being built is part filled, planned
  // is an outline, blocked is an alarm, demolished is struck out; the marks at
  // its right say the same, so the colour is never the only sign. Under a port,
  // its economies (or market links) side by side.
  import type { PlanFacilityV1, PlanStepV1 } from '$lib/api';
  import { economyColour, type ChartSegment } from './economy-presentation';
  import { layoutWords, withLayout } from './layouts';
  import type { PlannerSite } from './model';
  import PlanIcon from './PlanIcon.svelte';
  import { pointsShort, resultLabel } from './presentation';
  import { STATUS_LABELS } from './site-card';
  import { percentDone } from '$lib/features/haul/haul';

  let {
    site,
    index,
    facility,
    facilityName,
    showName,
    step,
    economy,
    elsewhere = null,
    share = null,
    selected,
    stale,
    chart = [],
    chartKind,
    chartLabel = '',
    onselect,
  }: {
    site: PlannerSite;
    /** Its place in the build order, from 0. */
    index: number;
    facility: PlanFacilityV1 | undefined;
    /** The facility as the picker calls it: "Military outpost". */
    facilityName: string;
    /** Its own name first, where it has one. */
    showName: boolean;
    step: PlanStepV1 | undefined;
    economy: { name: string; label: string } | null;
    /** Where it is, for a body no longer in the galaxy data. */
    elsewhere?: { name: string; state: string } | null;
    /** How far along the real site is, from 0 to 1, where it is being built
     * and is known. */
    share?: number | null;
    selected: boolean;
    stale: boolean;
    chart?: ChartSegment[];
    chartKind?: string;
    chartLabel?: string;
    onselect: (id: string) => void;
  } = $props();

  const name = $derived(showName ? site.name : '');
  /** The layout is in the title, not on the tile, to keep tiles short. */
  const inFull = $derived(withLayout(facilityName, site.layout));
  const checked = $derived(site.status === 'planned' ? step : undefined);
  /** "Being built", "needs 12 T3": what a finished or a buildable one has no
   * need to say. */
  const state = $derived.by((): string => {
    if (site.status === 'building' && share !== null)
      return `${percentDone(share)}% done`;
    if (site.status === 'building' || site.status === 'demolished')
      return STATUS_LABELS[site.status];
    if (!checked) return '';
    const short = ([2, 3] as const).flatMap((tier) => {
      const points = pointsShort(checked, tier);
      return points === null ? [] : [`${points} T${tier}`];
    });
    return short.length ? `needs ${short.join(', ')}` : '';
  });
  const label = $derived(
    [
      `Step ${index + 1}`,
      ...(index === 0 ? ['Primary Port'] : []),
      STATUS_LABELS[site.status],
      ...(name ? [name] : []),
      inFull,
      ...(economy ? [economy.label] : []),
      site.slot_kind === 'surface' ? 'Surface' : 'Orbital',
      ...(checked ? [resultLabel[checked.result]] : []),
      ...(elsewhere
        ? [elsewhere.name, elsewhere.state, 'location no longer current']
        : []),
    ].join(', '),
  );
  /** Its spoken name: the words on the tile, in the order they stand there,
   * so that it can be asked for by what it shows (WCAG 2.5.3); then what the
   * tile says by its colour and its marks. */
  const spoken = $derived(
    [
      name || facilityName,
      index + 1,
      ...(elsewhere ? [elsewhere.name, elsewhere.state] : []),
      ...(state ? [state] : []),
      ...(name ? [facilityName] : []),
      ...(facility ? [`Tier ${facility.tier}`] : []),
      ...(site.layout ? [`${layoutWords(site.layout)} layout`] : []),
      ...(index === 0 ? ['Primary Port'] : []),
      ...(state === STATUS_LABELS[site.status]
        ? []
        : [STATUS_LABELS[site.status]]),
      ...(economy ? [economy.label] : []),
      site.slot_kind === 'surface' ? 'Surface' : 'Orbital',
      ...(checked ? [resultLabel[checked.result]] : []),
      ...(elsewhere ? ['location no longer current'] : []),
    ].join(', '),
  );
</script>

<li
  class="plan-site-row"
  style:--economy-colour={economyColour(economy?.name ?? '')}
  style:--built={share === null ? undefined : `${share * 100}%`}
>
  <!-- svelte-ignore a11y_role_supports_aria_props_implicit (aria-description is for every role: Svelte's list is older) -->
  <button
    type="button"
    class="plan-tile"
    class:blocked={checked?.result === 'BLOCKED'}
    class:stale
    class:known-share={share !== null}
    title={label}
    aria-label={spoken}
    aria-description={`Step ${index + 1}`}
    aria-pressed={selected}
    data-plan-tile={site.site_id}
    data-status={site.status}
    onclick={() => onselect(site.site_id)}
  >
    <strong class="site-name">{name || facilityName}</strong>
    <PlanIcon kind={site.status} />
    <span class="tile-line">
      <span class="tile-number"
        >{#if index === 0}<span aria-hidden="true">★ </span>{/if}{index +
          1}</span
      ><span class="tile-kind"
        ><PlanIcon
          kind={site.slot_kind === 'surface' ? 'surface' : 'orbital'}
        /></span
      >
      <span class="tile-words">
        {#if elsewhere}<span
            class="site-type"
            title={`${elsewhere.name} · ${elsewhere.state}`}
            >{elsewhere.name} · {elsewhere.state}</span
          >{/if}
        {#if state}<span class="tile-state">{state}</span>{/if}
        {#if name}<span class="site-type" title={inFull}>{facilityName}</span
          >{/if}
        {#if facility}<span class="tile-tier">Tier {facility.tier}</span>{/if}
      </span>
    </span>
    {#if economy}<span
        class="economy-square"
        aria-hidden="true"
        title={economy.label}
        data-economy={economy.name}
        style:--economy-colour={economyColour(economy.name)}
      ></span>{/if}
    {#if checked}<PlanIcon kind={checked.result} />{/if}
  </button>
  {#if chart.length}
    <!-- Over the foot of the tile, with its own title on each part; a press on
         it is a press on the tile. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the tile under it is the control) -->
    <div
      class="economy-chart"
      class:stale
      role="img"
      aria-label={chartLabel}
      data-economy-chart={chartKind}
      data-site-id={site.site_id}
      onclick={() => onselect(site.site_id)}
    >
      {#each chart as segment (segment.name)}<span
          class="chart-segment"
          title={segment.title}
          data-economy-name={segment.name}
          style:width={`${segment.share * 100}%`}
          style:--economy-colour={economyColour(segment.name)}
        ></span>{/each}
    </div>
  {/if}
</li>

<style>
  .plan-site-row {
    /* Its economy's colour laid on the tile's own ground, as strong as the
       look wants it. */
    --lit: color-mix(
      in srgb,
      var(--economy-colour) var(--build-tint),
      var(--build-ground)
    );
    --lit-low: color-mix(
      in srgb,
      var(--economy-colour) var(--build-tint-low),
      var(--build-ground)
    );
    --edge: color-mix(
      in srgb,
      var(--economy-colour) var(--build-edge),
      var(--build-ground)
    );
    --halo: color-mix(
      in srgb,
      var(--economy-colour) var(--build-glow),
      transparent
    );
    position: relative;
    min-width: 0;
  }
  :global(.plan-workspace) .plan-tile {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 1px 0.2rem;
    width: 100%;
    min-width: 0;
    /* As tall as every other: room for a name on two lines, and for a port's
       economies along its foot, whether it has them or not. */
    height: 3.6rem;
    align-content: center;
    padding: 0.1rem 0.45rem 0.45rem 0.75rem;
    border: 1.5px solid transparent;
    border-radius: var(--radius-sm);
    background: linear-gradient(180deg, var(--lit), var(--lit-low));
    background-origin: border-box;
    box-shadow:
      var(--shadow-build),
      0 0 14px var(--halo);
    color: var(--build-text);
    font-size: 0.75rem;
    font-weight: 400;
    line-height: 1.2;
    text-align: left;
    transition:
      transform 0.15s var(--ease),
      box-shadow 0.15s var(--ease);
  }
  :global(.plan-workspace) .plan-tile:is(:hover, :focus-visible) {
    transform: var(--key-lift);
    box-shadow:
      var(--shadow-build),
      0 0 0 1.5px var(--economy-colour),
      0 0 18px color-mix(in srgb, var(--economy-colour) 55%, transparent);
  }
  :global(.plan-workspace) .plan-tile:active {
    transform: var(--key-sink);
  }
  .site-name {
    display: -webkit-box;
    overflow: hidden;
    font-size: 0.8rem;
    font-weight: 650;
    line-height: 1.12;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .plan-tile > :global(svg) {
    justify-self: end;
    width: 0.8rem;
    height: 0.8rem;
  }
  .tile-line {
    display: flex;
    grid-row: 2;
    grid-column: 1;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    white-space: nowrap;
  }
  .plan-tile > :global(svg:last-child) {
    grid-row: 2;
    grid-column: 2;
  }
  .tile-number {
    flex: none;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .tile-kind {
    display: inline-flex;
    flex: none;
  }
  /* One line: what does not fit goes, whole, rather than being cut in the
     middle of a word. (The tile's title has all of it.) */
  .tile-words {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    gap: 0 0.35rem;
    min-width: 0;
    height: 1.2em;
    overflow: hidden;
  }
  .tile-words > * {
    flex: none;
  }
  .tile-words > .site-type {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tile-state {
    font-weight: 650;
  }
  /* A build's economy: a bar down the tile's side, where the look does not
     fill the whole tile with its colour. */
  .economy-square {
    position: absolute;
    top: 0.3rem;
    bottom: 0.3rem;
    left: 0.3rem;
    width: 0.25rem;
    border-radius: 2px;
    background: var(--economy-colour, var(--text-muted));
    box-shadow: 0 0 8px var(--economy-colour, transparent);
    opacity: var(--build-strip);
  }
  /* Not built yet: an outline on the dark ground. */
  :global(.plan-workspace) .plan-tile:not([data-status='complete']) {
    border-color: var(--edge);
    background: linear-gradient(var(--build-ground), var(--build-ground));
    box-shadow: none;
    color: var(--text);
  }
  :global(.plan-workspace)
    .plan-tile:not([data-status='complete']):is(:hover, :focus-visible) {
    border-color: var(--economy-colour);
    box-shadow: 0 0 16px
      color-mix(in srgb, var(--economy-colour) 40%, transparent);
  }
  /* Being built: part filled. */
  :global(.plan-workspace) .plan-tile[data-status='building'] {
    background: repeating-linear-gradient(
      var(--build-stripes-turn),
      color-mix(
          in srgb,
          var(--economy-colour) var(--build-stripe),
          var(--build-ground)
        )
        0 var(--build-stripes-lit),
      var(--build-ground) var(--build-stripes-lit) var(--build-stripes-end)
    );
    background-origin: border-box;
  }
  /* The game has said how much of it is built: filled as far. */
  :global(.plan-workspace) .plan-tile[data-status='building'].known-share {
    background: linear-gradient(
      90deg,
      color-mix(
          in srgb,
          var(--economy-colour) var(--build-stripe),
          var(--build-ground)
        )
        var(--built),
      var(--build-ground) var(--built)
    );
    background-origin: border-box;
  }
  .plan-tile[data-status='demolished'] .economy-square {
    box-shadow: none;
    opacity: calc(var(--build-strip) * 0.4);
  }
  .plan-tile[data-status='planned'] :is(.tile-line, .tile-kind) {
    color: var(--text-muted);
  }
  /* How far along a build is, from its name at a glance: planned in italics in
     a quiet colour, being built in a warm yellow, finished as it is,
     demolished dimmed and struck out. The mark beside the name says it too. */
  .plan-tile[data-status='planned'] .site-name {
    color: var(--text-muted);
    font-style: italic;
  }
  .plan-tile[data-status='building'] .site-name {
    color: var(--warn);
  }
  .plan-tile[data-status='demolished'] .site-name {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  /* It cannot be built at its step. */
  :global(.plan-workspace) .plan-tile.blocked {
    border-color: var(--alarm);
    background: var(--hazard);
    background-origin: border-box;
    box-shadow: 0 0 14px color-mix(in srgb, var(--alarm) 45%, transparent);
  }
  .plan-tile.blocked :is(.site-name, .tile-line, .tile-kind) {
    color: var(--text);
  }
  /* The one whose card is open. */
  :global(.plan-workspace) .plan-tile[aria-pressed='true'] {
    outline: 3px solid var(--focus);
    outline-offset: 2px;
  }
  /* The last good answer, while a new one is worked out: its colour goes, its
     words stay readable. */
  .stale {
    filter: grayscale(1);
  }
  .economy-chart {
    position: absolute;
    right: 0.55rem;
    bottom: 0.25rem;
    left: 0.75rem;
    display: flex;
    height: 4px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--build-ground);
    box-shadow: 0 0 0 1px var(--build-ground);
    cursor: pointer;
  }
  .chart-segment {
    flex: 0 0 auto;
    min-width: 2px;
    height: 100%;
    background: var(--economy-colour);
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.plan-workspace) .plan-tile {
      transition: none;
    }
  }
</style>
