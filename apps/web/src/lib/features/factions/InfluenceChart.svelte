<script lang="ts">
  // The influence of a system's factions over the last weeks: a line for each,
  // the one in control and the strongest other standing out. The same colours
  // are beside the names in the list of factions, which is its key. The arrow
  // keys, or the pointer, go from reading to reading; every figure is in the
  // table under it.
  import type { FactionReading } from '$lib/api/client';
  import { clock, day, percent } from './factions';
  import {
    alongTime,
    chartTop,
    linePath,
    namedDays,
    readingLine,
  } from './influence-chart';

  let {
    readings,
    controlling,
    next,
  }: {
    /** The oldest first; at least two. */
    readings: readonly FactionReading[];
    /** Whose lines stand out: by name, as they stand now. */
    controlling: string | null;
    next: string | null;
  } = $props();

  const HEIGHT = 176;
  /** Room for a line's own thickness at the edges. */
  const EDGE = 4;
  let measured = $state(0);
  const width = $derived(measured || 640);

  const along = $derived(alongTime(readings));
  const top = $derived(chartTop(readings));
  const x = (at: number) => EDGE + along[at] * (width - 2 * EDGE);
  const y = (share: number) => EDGE + (1 - share / top) * (HEIGHT - 2 * EDGE);
  // The ones that stand out are drawn last, over the others.
  const names = $derived(
    [...new Set(readings.flatMap(({ shares }) => Object.keys(shares)))].sort(
      (a, b) => rank(a) - rank(b),
    ),
  );
  const rank = (name: string) =>
    name === controlling ? 2 : name === next ? 1 : 0;
  const named = $derived(namedDays(along, width < 420 ? 3 : 6));

  let picked = $state<number | null>(null);
  const last = $derived(readings.length - 1);
  const at = $derived(Math.min(picked ?? last, last));

  function follow(event: PointerEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const to = (event.clientX - box.left - EDGE) / (box.width - 2 * EDGE);
    let nearest = 0;
    along.forEach((one, index) => {
      if (Math.abs(one - to) < Math.abs(along[nearest] - to)) nearest = index;
    });
    picked = nearest;
  }
  function move(event: KeyboardEvent): void {
    const to = {
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    picked = Math.max(0, Math.min(last, to));
  }
  /** What is said above the chart: the two that matter, on the day picked. */
  const said = $derived(
    [controlling, next].filter(
      (name): name is string =>
        name !== null && readings[at].shares[name] !== undefined,
    ),
  );
</script>

<div class="influence-chart" data-testid="influence-chart">
  <p class="readout" aria-hidden="true" data-testid="influence-said">
    <strong>{day(readings[at].read_at)}</strong>
    {#each said as name (name)}
      <span class:lit={name === controlling} class:cool={name === next}
        ><b></b>{percent(readings[at].shares[name])}</span
      >
    {/each}
  </p>
  <div class="chart">
    <div class="scale" aria-hidden="true">
      <span>{Math.round(top * 100)}%</span><span
        >{Math.round(top * 500) / 10}%</span
      ><span>0</span>
    </div>
    <div
      class="plot"
      role="slider"
      tabindex="0"
      aria-label="Influence, reading by reading"
      aria-valuemin={1}
      aria-valuemax={readings.length}
      aria-valuenow={at + 1}
      aria-valuetext={readingLine(readings[at])}
      onkeydown={move}
      onpointermove={follow}
      onpointerdown={follow}
      onpointerleave={() => (picked = null)}
      onblur={() => (picked = null)}
      bind:clientWidth={measured}
    >
      <svg {width} height={HEIGHT} aria-hidden="true">
        {#each [top, top / 2, 0] as line (line)}
          <path class="grid" d={`M0 ${y(line)}H${width}`} />
        {/each}
        <path class="cursor" d={`M${x(at)} 0V${HEIGHT}`} />
        {#each names as name (name)}
          <path
            class={['line', { lit: name === controlling, cool: name === next }]}
            d={linePath(readings, name, x, y)}
          />
        {/each}
        {#each said as name (name)}
          <circle
            class:lit={name === controlling}
            cx={x(at)}
            cy={y(readings[at].shares[name])}
            r="4.5"
          />
        {/each}
      </svg>
    </div>
    <div class="days" aria-hidden="true">
      {#each named as index (index)}
        <span
          class:first={index === 0}
          class:last={index === last}
          style:left={`${(x(index) / width) * 100}%`}
          >{day(readings[index].read_at)}</span
        >
      {/each}
    </div>
  </div>
  <details>
    <summary>Every reading in figures</summary>
    <!-- It scrolls sideways, so the keyboard must reach it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="figures" role="region" aria-label="Every reading" tabindex="0">
      <table data-testid="influence-table">
        <thead>
          <tr>
            <th scope="col">Read</th>
            {#each names.toReversed() as name (name)}
              <th scope="col">{name}</th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each readings.toReversed() as reading (reading.read_at)}
            <tr>
              <th scope="row"
                >{day(reading.read_at)}
                <small>{clock(reading.read_at)}</small></th
              >
              {#each names.toReversed() as name (name)}
                <td
                  >{reading.shares[name] === undefined
                    ? ''
                    : percent(reading.shares[name])}</td
                >
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </details>
</div>

<style>
  .influence-chart {
    --lit-line: var(--accent);
    --cool-line: var(--cool);
    --quiet-line: var(--line-strong);
    min-width: 0;
  }
  .readout {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 1rem;
    margin: 0 0 0.6rem;
    font-family: var(--font-hud);
    font-size: 1.15rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .readout strong {
    min-width: 4rem;
    color: var(--text-muted);
  }
  .readout span {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .readout b {
    width: 1rem;
    height: 0;
    border-top: 3px solid var(--lit-line);
  }
  .readout .cool b {
    border-top-color: var(--cool-line);
    border-top-style: dashed;
  }
  .chart {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 0.6rem;
  }
  .scale {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    margin-block: -0.35rem;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.2rem;
    text-align: right;
  }
  .plot {
    min-width: 0;
    height: 176px;
    border-radius: var(--radius-sm);
    cursor: crosshair;
    touch-action: pan-y;
  }
  .plot:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 3px;
  }
  svg {
    display: block;
    max-width: 100%;
  }
  path {
    fill: none;
  }
  .grid {
    stroke: var(--line);
  }
  .cursor {
    stroke: var(--line-strong);
    opacity: 0;
  }
  .plot:is(:hover, :focus-visible) .cursor {
    opacity: 1;
  }
  .line {
    stroke: var(--quiet-line);
    stroke-width: 1.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .line.cool {
    stroke: var(--cool-line);
    stroke-width: 2;
    stroke-dasharray: 6 4;
  }
  .line.lit {
    stroke: var(--lit-line);
    stroke-width: 2.5;
  }
  circle {
    fill: var(--cool-line);
    stroke: var(--panel);
    stroke-width: 2;
  }
  circle.lit {
    fill: var(--lit-line);
  }
  .days {
    position: relative;
    grid-column: 2;
    height: 1.5rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .days span {
    position: absolute;
    top: 0.4rem;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .days .first {
    transform: none;
  }
  .days .last {
    transform: translateX(-100%);
  }
  details {
    margin-top: 0.75rem;
    font-size: 0.85rem;
  }
  summary {
    color: var(--neon-hi);
    cursor: pointer;
  }
  .figures {
    max-height: 20rem;
    margin-top: 0.6rem;
    overflow: auto;
  }
  table {
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 0.35rem 0.7rem 0.35rem 0;
    border-bottom: 1px solid var(--line);
    font-weight: 400;
    text-align: left;
    vertical-align: bottom;
  }
  tbody th {
    white-space: nowrap;
  }
  small {
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  thead th {
    min-width: 5.5rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
</style>
