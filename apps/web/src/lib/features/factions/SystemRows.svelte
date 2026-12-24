<script lang="ts" module>
  import type { Change, Chip } from './factions';

  /** One system's line in a table of them. */
  export interface SystemRow {
    id64: string;
    name: string;
    /** What it is to the member. */
    whose: string;
    /** Who runs it, or how the faction stands there. */
    who: string;
    share: string;
    lead: string;
    change: Change | null;
    chips: readonly Chip[];
    read: string;
  }
</script>

<script lang="ts">
  // Systems and how their factions stand, one on a line. Where the columns do
  // not fit, each is a small block.
  import { resolve } from '$app/paths';
  import Term from '$lib/features/explore/Term.svelte';
  import { day, HELP, signed } from './factions';
  import StateChips from './StateChips.svelte';

  let {
    id,
    title,
    rows,
    who,
    lead,
    leadHelp,
    changeHelp,
    ready,
  }: {
    id: string;
    title: string;
    rows: readonly SystemRow[];
    /** What the second column says: "Run by". */
    who: string;
    /** And the fourth: "Lead". */
    lead: string;
    leadHelp: string;
    changeHelp: string;
    /** The site keeps earlier readings. */
    ready: boolean;
  } = $props();
</script>

<section class="kit-panel others" aria-labelledby={id}>
  <h2 {id}>{title}</h2>
  <div class="rows" role="table" aria-labelledby={id}>
    <div class="row heads" role="row">
      <span role="columnheader">System</span>
      <span role="columnheader">{who}</span>
      <span role="columnheader" class="figure">Share</span>
      <span role="columnheader" class="figure"
        ><Term label={lead} help={leadHelp} /></span
      >
      <span role="columnheader" class="figure"
        ><Term label="Change" help={changeHelp} /></span
      >
      <span role="columnheader" class="states">States</span>
      <span role="columnheader"><Term label="Read" help={HELP.read} /></span>
    </div>
    {#each rows as row (row.id64)}
      <div class="row" role="row" data-faction-row={row.id64}>
        <span role="cell" class="system">
          <a href={resolve(`/system?system=${row.id64}&tab=factions`)}
            >{row.name}</a
          >
          <small>{row.whose}</small>
        </span>
        <span role="cell" class="ruler">{row.who}</span>
        <span role="cell" class="figure" data-head="Share">{row.share}</span>
        <span role="cell" class="figure" data-head={lead}>{row.lead}</span>
        <span role="cell" class="figure change" data-head="Change">
          {#if row.change}
            <b
              class:up={row.change.lead > 0}
              class:down={row.change.lead < 0 &&
                signed(row.change.lead) !== '0.0'}>{signed(row.change.lead)}</b
            >
            <small>since {day(row.change.since)}</small>
          {:else}
            <small>{ready ? 'not yet' : ''}</small>
          {/if}
        </span>
        <span role="cell" class="states"><StateChips chips={row.chips} /></span>
        <span role="cell" class="read">{row.read}</span>
      </div>
    {/each}
  </div>
</section>

<style>
  .others {
    container: others / inline-size;
    margin-bottom: 1rem;
    padding: 0.9rem 1rem 0.5rem;
  }
  h2 {
    margin: 0 0 0.6rem;
    font-size: 1.25rem;
  }
  a {
    color: var(--name);
    text-decoration: none;
  }
  a:is(:hover, :focus-visible) {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .row {
    display: grid;
    grid-template-columns:
      minmax(10rem, 1.3fr) minmax(10rem, 1.5fr) 4.5rem 4.5rem 6.5rem minmax(
        9.5rem,
        1.4fr
      )
      6rem;
    align-items: center;
    gap: 0.25rem 1rem;
    padding: 0.6rem 0.4rem;
    border-bottom: 1px solid var(--line);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .heads {
    padding-block: 0.3rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .system {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .ruler {
    overflow-wrap: anywhere;
  }
  .figure {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .row:not(.heads) .figure {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
  }
  .change b {
    font-weight: inherit;
  }
  .states {
    padding-left: 1rem;
  }
  .up {
    color: var(--ok);
  }
  .down {
    color: var(--danger);
  }
  .read {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  /* Where the seven columns do not fit, each system is a small block: its name
     and when it was read, who runs it, and the three figures with their names
     over them. */
  @container others (max-width: 58rem) {
    .heads {
      display: none;
    }
    .row {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      grid-template-areas: 'system system read' 'ruler ruler ruler' 'share lead change' 'states states states';
      padding-block: 0.8rem;
    }
    .system {
      grid-area: system;
    }
    .ruler {
      grid-area: ruler;
    }
    .read {
      grid-area: read;
      align-self: start;
      /* On one line: "55 minutes ago" is a little wider than its column. */
      justify-self: end;
      white-space: nowrap;
    }
    .states {
      grid-area: states;
      padding-left: 0;
    }
    .states:not(:has(ul)) {
      display: none;
    }
    .figure {
      align-self: start;
      text-align: left;
    }
    .figure::before {
      content: attr(data-head);
      display: block;
      color: var(--text-muted);
      font-family: var(--font-sans);
      font-size: 0.75rem;
      font-weight: 400;
    }
  }
</style>
