<script lang="ts">
  // The goods of a build, or of all that are being counted: how much of each
  // has been delivered, what is still to deliver, what the carriers hold and
  // what is still to buy. What is to buy stands first; what the carriers hold
  // already, and what is delivered, are a line each until they are asked for.
  // On a phone a good is one line, or a card where a carrier holds some of it.
  import { ChevronRight, Split } from '@lucide/svelte';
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
  import type { BroughtNow } from './brought';
  import type { onTheWay } from './sharing';
  import { PHONE_REM, tableShape, type TableShape } from './table-shape';

  let {
    table,
    carriers,
    coming,
    brought = null,
    underForm,
    ontaken,
  }: {
    table: HaulTable;
    /** The carriers whose goods are counted. */
    carriers: HaulCarrier[];
    /** What is on its way, under each good. */
    coming: ReturnType<typeof onTheWay>;
    /** What has just been brought. */
    brought?: BroughtNow | null;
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
  // Three parts, and what is to buy is first. Until a carrier is known all of
  // it is to buy.
  const toBuy = $derived(
    table.goods
      .filter((good) => !isCovered(good))
      .toSorted((a, b) => b.to_buy - a.to_buy),
  );
  const held = $derived(table.goods.filter(isCovered));
  const delivered = $derived(table.delivered ?? []);
  // With nothing left to buy, what is on the carriers is what is wanted here.
  let heldPressed = $state<boolean | null>(null);
  const heldOpen = $derived(heldPressed ?? toBuy.length === 0);
  let deliveredOpen = $state(false);
  /** Nothing of it there: an empty cell, so that what is there stands out. */
  const aboard = (amount: number): string => (amount > 0 ? tonnes(amount) : '');
  const goodsText = (count: number): string =>
    count === 1 ? '1 good' : `${count} goods`;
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

{#snippet row(good: HaulTable['goods'][number])}
  {@const split = isSplit(good, splitCarriers)}
  {@const news = brought?.goods.find(({ symbol }) => symbol === good.symbol)}
  <tr
    class:haul-row-brought={news}
    class:haul-row-one={(good.carrier ?? 0) === 0}
  >
    <th
      scope="row"
      title={`${tonnes(good.provided)} of ${tonnes(good.required)} delivered`}
      data-hint="over"
      style:--share={good.required > 0 ? good.provided / good.required : 0}
      ><span class="haul-good"
        ><span class="haul-good-name"
          >{good.name ?? good.symbol}{#if split}<span
              class="haul-mark haul-mark-split"
              data-testid="haul-split-mark"
              ><Split size={14} aria-hidden="true" /><Term
                label="Split"
                help="No one carrier holds all of it. Your carriers together do."
              /></span
            >{/if}</span
        ><span class="haul-share"></span></span
      >{#if news && brought}<span
          class="haul-news"
          data-testid="haul-row-brought"
          >{tonnes(news.tonnes)} brought, {brought.time}</span
        >{/if}{#if coming.has(good.symbol)}<OnTheWay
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
          />{/if}</td
      >{:else if carrierColumn && splitCarriers.length > 0}
      {#each splitCarriers as one, index (one.carrier_id)}
        <td
          class="haul-cell-carrier"
          class:haul-cell-none={onCarrier(good, one) === 0}
          data-label={carrierLabel(one, index)}
          data-testid="haul-carrier-cell">{aboard(onCarrier(good, one))}</td
        >
      {/each}
    {:else if carrierColumn}<td
        class="haul-cell-carrier"
        class:haul-cell-none={(good.carrier ?? 0) === 0}
        data-label="On your carrier">{aboard(good.carrier ?? 0)}</td
      >{/if}
    {#if carrierColumn}<td
        class="haul-cell-buy"
        class:haul-cell-none={good.to_buy === 0}
        data-label="Still to buy">{tonnes(good.to_buy)}</td
      >{/if}
  </tr>
{/snippet}

<!-- A part of the goods that is one line until it is asked for. -->
{#snippet part(words: string, open: boolean, press: () => void, id: string)}
  <tr class="haul-part">
    <th scope="rowgroup" colspan={2 + carrierSpan + (carrierColumn ? 1 : 0)}
      ><button
        type="button"
        aria-expanded={open}
        onclick={press}
        data-testid={id}
        ><ChevronRight size={16} aria-hidden="true" />{words}</button
      ></th
    >
  </tr>
{/snippet}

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
        <th scope="col" class="haul-head-plain"
          >Good <span class="haul-bar-means">(bar: delivered so far)</span></th
        >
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
      {#each toBuy as good (good.symbol)}{@render row(good)}{/each}
    </tbody>
    {#if held.length > 0}
      <tbody>
        {@render part(
          `${goodsText(held.length)}, ${tonnes(
            held.reduce((sum, good) => sum + good.left, 0),
          )}: on your ${carriers.length > 1 ? 'carriers' : 'carrier'}`,
          heldOpen,
          () => (heldPressed = !heldOpen),
          'haul-held',
        )}
        {#if heldOpen}{#each held as good (good.symbol)}{@render row(
              good,
            )}{/each}{/if}
      </tbody>
    {/if}
    {#if delivered.length > 0}
      <tbody>
        {@render part(
          `${goodsText(delivered.length)} delivered`,
          deliveredOpen,
          () => (deliveredOpen = !deliveredOpen),
          'haul-delivered',
        )}
        {#if deliveredOpen}
          {#each delivered as good (good.symbol)}
            <tr class="haul-row-delivered" data-testid="haul-delivered-row">
              <th scope="row">{good.name ?? good.symbol}</th>
              <td class="haul-cell-needed" data-label="Still to deliver"
                >{tonnes(0)}</td
              >
              {#each carrierSlots as slot (slot)}<td></td>{/each}
              {#if carrierColumn}<td></td>{/if}
            </tr>
          {/each}
        {/if}
      </tbody>
    {/if}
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
  /* Room for the lit edge of a good that has just changed, on every line: the
     names and the bars stay in line. */
  .haul-table tr > :first-child {
    padding-left: 0.6rem;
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
  /* The bars all start at one place: a name longer than its room takes a
     second line. */
  .haul-good {
    display: grid;
    grid-template-columns: 13.5rem minmax(3rem, 1fr);
    align-items: center;
    gap: 0.75rem;
  }
  .haul-good-name {
    white-space: normal;
  }
  .haul-share {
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
    grid-template-columns: minmax(0, 1fr);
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
  .haul-cell-none:is(.haul-cell-carrier, .haul-cell-buy) {
    color: var(--text-dim);
    font-weight: 400;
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
    font-size: 0.75rem;
    font-weight: 600;
    text-decoration: none;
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
  /* What has just come in: a lit edge, and how much of it. */
  .haul-row-brought th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--ok);
  }
  .haul-news {
    display: block;
    color: var(--ok);
    font-size: 0.78rem;
    font-weight: 600;
  }
  .haul-table .haul-part th {
    padding-block: 0.3rem;
    text-align: left;
  }
  .haul-part button {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.25rem;
    padding: 0 0.4rem 0 0;
    border: 0;
    background: none;
    color: var(--heading);
    font: inherit;
    font-weight: 650;
    text-align: left;
    cursor: pointer;
  }
  .haul-part button[aria-expanded='true'] :global(svg) {
    transform: rotate(90deg);
  }
  .haul-part button:hover {
    color: var(--neon-hi);
  }
  .haul-part button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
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
     which say whose each is and its room, the first, which says what the bars
     are, and the last one: a good that no
     carrier holds is one line, with what is to buy of it under that heading.
     Its two figures would be the same one twice. */
  @media (max-width: 40rem) {
    /* Room at the side for the mark of what has just come in: this box cuts
       off what is outside it. */
    .haul-table-scroll {
      margin-left: -0.6rem;
      padding-left: 0.6rem;
    }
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
    .haul-table thead th {
      flex: 1 1 8rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      text-align: left;
    }
    .haul-table thead th.haul-head-plain {
      display: none;
    }
    .haul-table thead th.haul-head-plain:is(:first-child, :last-child) {
      display: block;
      flex: 1 0 100%;
      padding: 0;
      border: 0;
    }
    .haul-table thead th.haul-head-plain:last-child {
      text-align: right;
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
    .haul-table tr > :first-child {
      padding-left: 0;
    }
    .haul-table th[scope='row'] {
      grid-column: 1 / -1;
    }
    .haul-table tbody th[scope='row'] {
      padding-bottom: 0.25rem;
      font-weight: 650;
    }
    .haul-good {
      grid-template-columns: minmax(0, 1fr);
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
      font-size: 0.75rem;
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
    .haul-table tbody tr.haul-row-one {
      grid-template-columns: minmax(0, 1fr) minmax(5rem, auto);
      align-items: center;
    }
    .haul-table tbody .haul-row-one th[scope='row'] {
      grid-column: 1;
      padding-bottom: 0;
    }
    .haul-table tbody .haul-row-one td {
      display: none;
    }
    .haul-table tbody .haul-row-one td:last-child {
      display: block;
      text-align: right;
      font-size: 1rem;
    }
    /* Said once, at the top of the column. It is still read out. */
    .haul-table .haul-row-one td[data-label]::before {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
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
    /* The mark down the side belongs to the whole card now, and stands in the
       panel's own edge. */
    .haul-table .haul-row-brought th[scope='row'] {
      box-shadow: none;
    }
    .haul-table tr.haul-row-brought {
      position: relative;
    }
    .haul-table tr.haul-row-brought::before {
      content: '';
      position: absolute;
      inset: 0 auto 0 -0.6rem;
      width: 3px;
      background: var(--ok);
    }
    .haul-table tr.haul-part {
      padding-block: 0.2rem;
    }
    .haul-table .haul-part th {
      grid-column: 1 / -1;
    }
  }
</style>
