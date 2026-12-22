<script lang="ts">
  // "Where to buy" in the Map page's panel: Haul's fewest stops in their order,
  // each with what to buy there and how much, and the other stations after
  // them. Pressing one looks at its system. Everything said here came with
  // Haul's answer.
  import CopyText from '$lib/components/CopyText.svelte';
  import {
    goodFor,
    howMany,
    marketAge,
    othersOf,
    outOfDate,
    stopsOf,
    whenSearched,
    whereItIs,
    type StationToBuyAt,
    type WhereToBuy,
  } from '$lib/galaxy-map/where-to-buy';
  import { tonnes } from '$lib/features/haul/haul';

  let {
    buying,
    haulHref,
    picked,
    onpick,
  }: {
    buying: WhereToBuy;
    /** Haul's own Where to buy, to look again. */
    haulHref: string;
    /** The system whose card is open. */
    picked: string | null;
    onpick: (id64: string) => void;
  } = $props();

  const now = new Date();
  const stops = $derived(stopsOf(buying));
  const others = $derived(othersOf(buying));
  const old = $derived(outOfDate(buying, now));
  const onMap = (station: StationToBuyAt): boolean =>
    station.id64 in buying.places;
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- the page resolves it -->
{#if old}
  <p class="old" role="status" data-buying-old>
    {old} <a href={haulHref}>Search again in Haul</a>
  </p>
{/if}
<p class="when" data-buying-when>
  You searched at {whenSearched(buying.searchedAt, now)}, within {buying.withinLy}
  ly of {buying.from?.name ?? 'the build'}.
  {#if !old}<a href={haulHref}>Open in Haul</a>{/if}
</p>
<!-- eslint-enable svelte/no-navigation-without-resolve -->

{#snippet station(one: StationToBuyAt)}
  <button
    type="button"
    data-map-pick={one.id64}
    aria-label={`${one.name}, ${one.system}`}
    aria-current={picked === one.id64 ? 'true' : undefined}
    disabled={!onMap(one)}
    onclick={() => onpick(one.id64)}>{one.name}</button
  >
  <span class="system">{one.system}<CopyText text={one.system} /></span>
  <span class="where"
    >{whereItIs(one)}<br /><span class:careful={one.old}
      >{marketAge(one, now)}</span
    >{#if !onMap(one)}<br />Not on the map: we do not know where it is{/if}</span
  >
{/snippet}

{#if stops.length}
  <ol class="stops" aria-label="Fewest stops">
    {#each stops as one (one.market)}
      <li data-buying-stop={one.stop}>
        <span class="number" aria-hidden="true">{one.stop}</span>
        <div>
          {@render station(one)}
          <ul class="goods" aria-label={`Buy at ${one.name}`}>
            {#each one.goods as good (good.name)}
              <li>
                <span>{good.name}</span>
                <b>{tonnes(good.tonnes)}</b>{#if good.short}
                  <small>all it has</small>{/if}
              </li>
            {/each}
          </ul>
        </div>
      </li>
    {/each}
  </ol>
{/if}
{#if buying.left.length}
  <p class="left" data-buying-left>
    Not at these stops: {buying.left
      .map((good) => `${good.name} ${tonnes(good.tonnes)}`)
      .join(', ')}.
  </p>
{/if}
{#if others.length}
  <details data-buying-others open={stops.length === 0}>
    <summary
      >{howMany(others.length, 'other station', 'other stations')}</summary
    >
    <ul class="others">
      {#each others as one (one.market)}
        <li>
          {@render station(one)}
          <span class="where">{goodFor(one, buying)}</span>
        </li>
      {/each}
    </ul>
  </details>
{/if}

<style>
  p {
    margin: 0 0 0.4rem;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  a {
    text-decoration: underline;
  }
  .old,
  .careful {
    color: var(--warn);
  }
  ol,
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .stops {
    display: grid;
    gap: 0.45rem;
    margin-bottom: 0.45rem;
  }
  .stops > li {
    position: relative;
    display: grid;
    grid-template-columns: 1.6rem minmax(0, 1fr);
    gap: 0.4rem;
    padding: 0.5rem 0.55rem 0.55rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
  }
  .stops > li:has([aria-current]),
  .others > li:has([aria-current]) {
    border-color: var(--accent);
  }
  .number {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.6rem;
    font-weight: 700;
    line-height: 1.1;
    text-align: center;
  }
  button {
    display: block;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.2;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  /* The whole plate takes the press; the copy button lies over it. */
  button::after {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-sm);
    content: '';
  }
  .system :global(button) {
    position: relative;
    z-index: 1;
  }
  .stops > li:hover:has(button:enabled),
  .others > li:hover:has(button:enabled) {
    border-color: var(--key-line-lit);
  }
  button:disabled {
    cursor: default;
  }
  button:focus-visible {
    outline: none;
  }
  button:focus-visible::after,
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .system {
    display: flex;
    align-items: center;
    font-size: 0.82rem;
  }
  .where {
    display: block;
    color: var(--text-muted);
    font-size: 0.76rem;
    line-height: 1.45;
  }
  .goods {
    margin-top: 0.3rem;
    font-size: 0.8rem;
  }
  .goods li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.4rem;
    padding: 0.1rem 0;
  }
  .goods b {
    margin-left: auto;
    color: var(--number);
    font-variant-numeric: tabular-nums;
  }
  .goods small {
    flex-basis: 100%;
    color: var(--warn);
    text-align: right;
  }
  details {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  summary {
    cursor: pointer;
  }
  .others {
    position: relative;
    display: grid;
    gap: 0.3rem;
    max-height: 18rem;
    margin-top: 0.3rem;
    overflow: auto;
    scrollbar-width: thin;
  }
  .others > li {
    position: relative;
    padding: 0.35rem 0.55rem 0.45rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
  }
  .others button {
    font-size: 0.92rem;
  }
</style>
