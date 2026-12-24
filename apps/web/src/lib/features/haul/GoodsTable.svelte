<script lang="ts">
  // The goods of a build, or of all that are being counted: how much of each
  // has been delivered, what is still to deliver, what the carriers hold and
  // what is still to buy. On a phone each good is a card.
  import { Check, Split } from '@lucide/svelte';
  import type { HaulCarrier, HaulTable } from '$lib/api/client';
  import Term from '$lib/features/explore/Term.svelte';
  import { windowRem } from '$lib/look/window-width';
  import { carrierHeading, carrierRoom } from './carrier-fit';
  import {
    carrierColumns,
    carrierLabel,
    eachHolds,
    isCovered,
    isSplit,
    onCarrier,
    showsCarrier,
    tonnes,
  } from './haul';
  import OnTheWay from './OnTheWay.svelte';
  import { onceAFrame } from './once-a-frame';
  import type { onTheWay } from './sharing';
  import { PHONE_REM, tableShape, type TableShape } from './table-shape';

  let {
    table,
    carriers,
    coming,
    underForm,
    ontaken,
  }: {
    table: HaulTable;
    /** The carriers whose goods are counted. */
    carriers: HaulCarrier[];
    /** What is on its way, under each good. */
    coming: ReturnType<typeof onTheWay>;
    /** Whether a form stands above the table, so that its headings cannot
     * stand beside the panel's own name. */
    underForm: boolean;
    ontaken: () => void;
  } = $props();

  // Until a carrier is known, still to buy is still needed: one column says
  // it.
  const carrierColumn = $derived(showsCarrier(table));
  // Two or more carriers: a column each, headed by the commander's name.
  const splitCarriers = $derived(carrierColumns(carriers));
  // With one carrier the column has one heading, and its room goes there.
  const onlyCarrierRoom = $derived(
    carriers.length === 1 ? carrierRoom(carriers[0]) : null,
  );
  // How much of the table there is room for. The width is 0 until it is on the
  // screen, and on a phone, where each good is a card with room for all of it.
  let tableRem = $state(0);
  let was: TableShape = 'whole';
  const shape = $derived(
    (was = tableShape(tableRem, splitCarriers.length, was)),
  );
  // The carriers' columns, unless they share one because there is no room.
  const columnsOfTheirOwn = $derived(shape === 'merged' ? [] : splitCarriers);
  const carrierSpan = $derived(
    carrierColumn ? Math.max(1, columnsOfTheirOwn.length) : 0,
  );
  // One empty cell for each carrier column, for the rows with no figures.
  const carrierSlots = $derived(
    Array.from({ length: carrierSpan }, (_, slot) => slot),
  );
  /** Keeps the table's width, in the page's own letter sizes. Another shape is
   * another height, of the table and of the page, so it is never taken while
   * the browser is still telling sizes. */
  function measure(node: HTMLElement): () => void {
    const read = (): void => {
      const rem = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      tableRem = windowRem() <= PHONE_REM ? 0 : node.clientWidth / (rem || 16);
    };
    read();
    const { ask, stop } = onceAFrame(read);
    window.addEventListener('resize', ask);
    const watcher =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(ask);
    watcher?.observe(node);
    return () => {
      window.removeEventListener('resize', ask);
      watcher?.disconnect();
      stop();
    };
  }
</script>

<div
  class="haul-table-scroll"
  class:haul-table-lifted={shape === 'whole' &&
    !underForm &&
    (splitCarriers.length > 0 || onlyCarrierRoom !== null)}
  {@attach measure}
>
  <table
    class="haul-table"
    class:haul-table-snug={shape !== 'whole'}
    data-testid="haul-table"
  >
    <thead>
      <tr>
        <th scope="col" class="haul-head-plain">Good</th>
        <th scope="col" class="haul-head-plain">Still to deliver</th>
        {#if carrierColumn && shape === 'merged'}<th
            scope="col"
            class="haul-head-plain"
            data-testid="haul-carriers-merged"
            ><Term
              label="On carriers"
              help={splitCarriers.map(carrierHeading).join('. ')}
            /></th
          >
        {:else if carrierColumn && splitCarriers.length > 0}
          {#each splitCarriers as one, index (one.carrier_id)}
            {@const room = carrierRoom(one)}
            <th
              scope="col"
              class="haul-carrier-head"
              data-testid="haul-carrier-head"
              >{carrierLabel(
                one,
                index,
              )}{#if one.commander_name && one.callsign}<span
                  class="haul-carrier-sub">{one.callsign}</span
                >{/if}{#if room !== null}<span
                  class="haul-carrier-room"
                  data-testid="haul-carrier-room">{tonnes(room)} free</span
                >{/if}</th
            >
          {/each}
        {:else if carrierColumn}<th
            scope="col"
            class:haul-head-plain={onlyCarrierRoom === null}
            class:haul-carrier-head={onlyCarrierRoom !== null}
            >On your carrier{#if onlyCarrierRoom !== null}<span
                class="haul-carrier-room"
                data-testid="haul-carrier-room"
                >{tonnes(onlyCarrierRoom)} free</span
              >{/if}</th
          >{/if}
        {#if carrierColumn}<th scope="col" class="haul-head-plain"
            >Still to buy</th
          >{/if}
      </tr>
    </thead>
    <tbody>
      {#each table.goods as good (good.symbol)}
        <tr
          class:haul-row-covered={isCovered(good) &&
            !isSplit(good, splitCarriers)}
          class:haul-row-split={isSplit(good, splitCarriers)}
        >
          <th
            scope="row"
            title={`${tonnes(good.provided)} of ${tonnes(good.required)} delivered`}
            style:--share={good.required > 0
              ? good.provided / good.required
              : 0}
            ><span class="haul-good"
              ><span class="haul-good-name"
                >{good.name ??
                  good.symbol}{#if isSplit(good, splitCarriers)}<span
                    class="haul-mark haul-mark-split"
                    data-testid="haul-split-mark"
                    ><Split size={14} aria-hidden="true" />Split</span
                  >{:else if isCovered(good)}<span
                    class="haul-mark haul-mark-covered"
                    ><Check size={14} aria-hidden="true" />Covered</span
                  >{/if}</span
              ><span class="haul-share"></span></span
            >{#if coming.has(good.symbol)}<OnTheWay
                lines={coming.get(good.symbol) ?? []}
                good={good.name ?? good.symbol}
                {ontaken}
              />{/if}</th
          >
          <td class="haul-cell-needed" data-label="Still to deliver"
            >{tonnes(good.left)}</td
          >
          {#if carrierColumn && shape === 'merged'}<td
              class="haul-cell-carrier"
              class:haul-cell-none={(good.carrier ?? 0) === 0}
              data-label="On carriers"
              data-testid="haul-carriers-cell"
              >{#if (good.carrier ?? 0) > 0}<Term
                  label={tonnes(good.carrier ?? 0)}
                  help={eachHolds(good, splitCarriers)}
                />{:else}{tonnes(0)}{/if}</td
            >{:else if carrierColumn && splitCarriers.length > 0}
            {#each splitCarriers as one, index (one.carrier_id)}
              <td
                class="haul-cell-carrier"
                class:haul-cell-none={onCarrier(good, one) === 0}
                data-label={carrierLabel(one, index)}
                data-testid="haul-carrier-cell"
                >{tonnes(onCarrier(good, one))}</td
              >
            {/each}
          {:else if carrierColumn}<td
              class="haul-cell-carrier"
              class:haul-cell-none={(good.carrier ?? 0) === 0}
              data-label="On your carrier">{tonnes(good.carrier ?? 0)}</td
            >{/if}
          {#if carrierColumn}<td class="haul-cell-buy" data-label="Still to buy"
              >{tonnes(good.to_buy)}</td
            >{/if}
        </tr>
      {/each}
      {#each table.delivered ?? [] as good (good.symbol)}
        <tr class="haul-row-delivered" data-testid="haul-delivered-row">
          <th scope="row"
            >{good.name ?? good.symbol}<span
              class="haul-mark haul-mark-delivered"
              ><Check size={14} aria-hidden="true" />Delivered</span
            ></th
          >
          <td class="haul-cell-needed" data-label="Still to deliver"
            >{tonnes(0)}</td
          >
          {#each carrierSlots as slot (slot)}<td></td>{/each}
          {#if carrierColumn}<td></td>{/if}
        </tr>
      {/each}
    </tbody>
    <tfoot>
      <tr>
        <th scope="row">Total</th>
        <td
          class="haul-cell-needed"
          data-label="Still to deliver"
          data-testid="haul-left-total">{tonnes(table.left_t)}</td
        >
        {#each carrierSlots as slot (slot)}<td></td>{/each}
        {#if carrierColumn}<td
            class="haul-cell-buy"
            data-label="Still to buy"
            data-testid="haul-buy-total">{tonnes(table.to_buy_t)}</td
          >{/if}
      </tr>
    </tfoot>
  </table>
</div>
{#if table.goods.some(isCovered)}
  <p class="state-copy haul-legend" data-testid="haul-legend">
    {#if table.goods.some((good) => isCovered(good) && !isSplit(good, splitCarriers))}<span
        class="haul-mark haul-mark-covered">Covered</span
      >
      your carrier already holds all that is left.{/if}
    {#if table.goods.some((good) => isSplit(good, splitCarriers))}<span
        class="haul-mark haul-mark-split">Split</span
      >
      no one carrier holds all of it, but your carriers together do.{/if}
  </p>
{/if}

<style>
  /* The goods: a bar for how much of each has been delivered, and its figures
     in columns of their own. */
  .haul-table-scroll {
    overflow-x: auto;
  }
  /* Headings of two lines and more stand beside the panel's own name, where
     there is width for both. */
  @media (width > 56.25rem) {
    .haul-table-lifted {
      margin-top: -1.9rem;
    }
  }
  .haul-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
  }
  .haul-table th,
  .haul-table td {
    padding: 0.42rem 0.75rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
  }
  .haul-table tr > :first-child {
    padding-left: 0.25rem;
  }
  .haul-table tr > :last-child {
    padding-right: 0.25rem;
  }
  .haul-table th[scope='row'],
  .haul-table thead th:first-child {
    text-align: left;
  }
  .haul-table tbody th {
    width: 100%;
    font-weight: 500;
  }
  /* The bars start at one place, or after a name that is longer than most: a
     name and its mark never lie over one. */
  .haul-good {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .haul-good-name {
    min-width: 13.5rem;
    white-space: normal;
  }
  .haul-share {
    flex: 1 1 3rem;
    min-width: 3rem;
    height: 0.56rem;
    border-radius: var(--bar-radius);
    background:
      var(--bar-face) 0 / calc(var(--share, 0) * 100%) 100% no-repeat,
      var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  .haul-table tbody tr:hover {
    background: var(--neon-soft);
  }
  /* Less room: the bar is a line under the name, and a long name takes a
     second line. table-shape.ts says when. */
  .haul-table-snug tbody th {
    min-width: 10.5rem;
    white-space: normal;
  }
  .haul-table-snug .haul-good {
    display: grid;
    gap: 0.25rem;
  }
  .haul-table-snug .haul-good-name {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .haul-table-snug .haul-share {
    min-width: 0;
    height: 0.25rem;
  }
  .haul-table-snug :is(th, td) {
    padding-inline: 0.55rem;
  }
  .haul-table thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 500;
    /* A heading may wrap (a commander's name, "Still to deliver") so that a table
       with a column for each carrier fits beside the list of builds. */
    white-space: normal;
    vertical-align: bottom;
  }
  .haul-table thead .haul-head-plain {
    white-space: nowrap;
  }
  .haul-carrier-head {
    min-width: 8.75rem;
    overflow-wrap: anywhere;
  }
  .haul-table-snug .haul-carrier-head {
    min-width: 7rem;
  }
  .haul-cell-needed {
    font-weight: 650;
  }
  .haul-cell-carrier {
    color: var(--text-muted);
  }
  .haul-cell-carrier.haul-cell-none {
    color: var(--text-dim);
  }
  .haul-cell-buy {
    color: var(--neon);
    font-weight: 700;
  }
  .haul-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-inline: 0.5rem 0;
    padding: 0.05rem 0.45rem;
    border: 1px solid;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    font-weight: 600;
    text-decoration: none;
  }
  .haul-legend {
    margin: 0.75rem 0 0;
    color: var(--text-muted);
    font-size: 0.82rem;
    line-height: 1.7;
  }
  .haul-legend .haul-mark {
    margin-inline: 0 0.25rem;
  }
  .haul-mark-covered {
    border-color: var(--badge-good-line);
    background: var(--badge-good-face);
    color: var(--badge-good-text);
  }
  .haul-mark-delivered {
    border-color: var(--badge-quiet-line);
    background: var(--badge-quiet-face);
    color: var(--badge-quiet-text);
  }
  .haul-mark-split {
    border-color: var(--badge-line);
    background: var(--badge-face);
    color: var(--badge-text);
  }
  .haul-carrier-sub {
    display: block;
    font-weight: 400;
    color: var(--text-muted);
  }
  .haul-carrier-room {
    display: block;
    font-weight: 600;
    color: var(--text);
  }
  .haul-row-split th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--warn);
  }
  .haul-row-covered th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--ok);
  }
  :is(.haul-row-split, .haul-row-covered) th[scope='row'] {
    padding-left: 0.6rem;
  }
  .haul-row-delivered th,
  .haul-row-delivered td {
    color: var(--text-dim);
    text-decoration: line-through;
  }
  .haul-table tfoot :is(th, td) {
    border-bottom: 0;
    font-weight: 700;
  }

  /* On a phone six columns do not fit, and "Still to buy" was the one pushed
     off the side. So each good becomes a card: its name, how much of it has
     been delivered, then its figures three to a line, each under its column's
     name (the cell's data-label), with "Still to buy" second instead of last.
     A carrier with none of the good is left out of its card, so most cards are
     two lines. The table's own headings are put away, except the carriers',
     which say whose each is and its room. */
  @media (max-width: 40rem) {
    .haul-table,
    .haul-table thead,
    .haul-table tbody,
    .haul-table tfoot {
      display: block;
    }
    .haul-table thead tr {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      padding-bottom: 0.5rem;
    }
    .haul-table thead th.haul-head-plain {
      display: none;
    }
    .haul-table thead th {
      flex: 1 1 8rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      text-align: left;
    }
    .haul-table tbody tr,
    .haul-table tfoot tr {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.3rem 0.6rem;
      padding: 0.6rem 0;
      border-bottom: 1px solid var(--line);
    }
    .haul-table tfoot tr {
      border-bottom: none;
    }
    .haul-table tbody :is(th, td),
    .haul-table tfoot :is(th, td) {
      width: auto;
      min-width: 0;
      padding: 0;
      border-bottom: none;
      text-align: left;
      white-space: normal;
    }
    .haul-table th[scope='row'] {
      grid-column: 1 / -1;
    }
    .haul-table tbody th[scope='row'] {
      padding-bottom: 0.25rem;
      font-weight: 650;
    }
    .haul-good {
      display: grid;
      gap: 0.35rem;
    }
    .haul-good-name {
      min-width: 0;
    }
    .haul-share {
      height: 0.4rem;
    }
    .haul-table td[data-label]::before {
      content: attr(data-label);
      display: block;
      color: var(--text-muted);
      font-size: 0.72rem;
      font-weight: 400;
      line-height: 1.25;
      overflow-wrap: anywhere;
    }
    /* The name on top and the figure at the foot, so figures line up when
       one name takes two lines. */
    .haul-table tbody td,
    .haul-table tfoot td {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .haul-table td:empty,
    .haul-table td.haul-cell-none,
    .haul-table .haul-row-delivered td {
      display: none;
    }
    .haul-table .haul-row-delivered th[scope='row'] {
      padding-bottom: 0;
    }
    .haul-cell-needed {
      order: 1;
    }
    .haul-cell-buy {
      order: 2;
    }
    .haul-cell-carrier {
      order: 4;
    }
    /* The mark down the side belongs to the whole card now. */
    :is(.haul-row-covered, .haul-row-split) th[scope='row'] {
      box-shadow: none;
    }
    .haul-table tr:is(.haul-row-covered, .haul-row-split) {
      padding-left: 0.6rem;
    }
    .haul-table tr.haul-row-covered {
      box-shadow: inset 3px 0 0 var(--ok);
    }
    .haul-table tr.haul-row-split {
      box-shadow: inset 3px 0 0 var(--warn);
    }
  }
</style>
