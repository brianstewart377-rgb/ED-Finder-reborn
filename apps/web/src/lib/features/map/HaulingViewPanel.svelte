<script lang="ts">
  // The Map's panel for Hauling: how much is still to buy and how long until a carrier
  // leaves, the signs on the map (each line of the key switches its own), the stops in
  // their order with what to buy at each, and what else has a sign as lists, for the
  // keyboard. Where there are no stops, the way to Haul, which looks for them.
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import { wait } from '$lib/features/haul/carrier-where';
  import { tonnes } from '$lib/features/haul/haul';
  import WhosePlace from '$lib/features/last-seen/WhosePlace.svelte';
  import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import {
    othersOf,
    outOfDate,
    whenSearched,
    type WhereToBuy,
  } from '$lib/galaxy-map/where-to-buy';
  import { counted } from '$lib/words/figures';
  import { thisMinute } from '$lib/words/this-minute';
  import type { HaulingRowId, HaulingView } from './hauling-view';
  import type { createMyHauling } from './my-hauling.svelte';
  import SignedSystem from './SignedSystem.svelte';
  import SignKey from './SignKey.svelte';

  let {
    view,
    hauling,
    where,
    buying,
    haulHref,
    gone,
    off,
    picked,
    camera,
    onswitch,
    onpick,
  }: {
    view: HaulingView;
    hauling: ReturnType<typeof createMyHauling>;
    where: LastSeen;
    /** Haul's search that this tab holds. */
    buying: WhereToBuy | null;
    /** Haul, with Where to buy open on that search, or on no one. */
    haulHref: string;
    /** They came for a search that this tab no longer has. */
    gone: boolean;
    off: ReadonlySet<HaulingRowId>;
    picked: string | null;
    /** The keys that move the camera. */
    camera: Snippet;
    onswitch: (row: HaulingRowId) => void;
    onpick: (id64: string) => void;
  } = $props();

  const WHAT = {
    builds: 'your builds',
    ticks: 'which builds you ticked',
    carriers: 'your carriers',
    stops: 'the stops you sent to EDMC',
    plans: 'what your planned builds take',
    places: 'where some of the systems are',
  };
  const now = $derived(thisMinute());
  const { list } = $derived(hauling);
  const failed = $derived(
    Object.entries(hauling.asked).flatMap(([what, stands]) =>
      stands === 'failed' ? [what as keyof typeof WHAT] : [],
    ),
  );
  const waits = $derived(
    Object.values(hauling.asked).includes('waiting') && !failed.length,
  );
  const many = (id: HaulingRowId): string =>
    hauling.asked[id === 'carrier' ? 'carriers' : 'builds'] === 'failed' ||
    (id === 'waiting' && hauling.asked.ticks === 'failed')
      ? 'not known'
      : '…';
  const old = $derived(
    list?.searched && buying ? outOfDate(buying, now) : null,
  );
  const others = $derived(
    list?.searched && buying ? othersOf(buying).length : 0,
  );
  const whose = $derived(
    where.chosen?.commander ?? where.noPlace?.commander ?? null,
  );
  /** Nothing to buy, nothing being built and no carrier. */
  const nothing = $derived(
    !waits &&
      !failed.length &&
      !list &&
      !gone &&
      hauling.haul?.builds.length === 0 &&
      hauling.carriers?.carriers.length === 0,
  );
</script>

{#snippet then()}
  {#each view.then as row (row.key)}
    <SignedSystem {row} {picked} {onpick} />
  {/each}
{/snippet}

<!-- eslint-disable svelte/no-navigation-without-resolve -- the page resolves it -->
{#if hauling.visitor === 'checking'}
  <p class="quiet" role="status">Checking your sign-in…</p>
{:else if hauling.visitor === 'not-checked'}
  <p class="quiet" role="alert">
    Your sign-in could not be checked.
    <button type="button" class="again" onclick={() => void auth.bootstrap()}
      >Try again</button
    >
  </p>
{:else if hauling.visitor === 'signed-out'}
  <Nothing
    title="Sign in to see your hauling here"
    data-testid="map-view-signed-out"
  >
    The stops to buy at, your carriers and the builds that wait for goods.
    Without an account the map has its layers.
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{:else if nothing}
  <Nothing title="Nothing to haul yet" data-testid="map-nothing-to-haul">
    Dock at a construction site of yours with EDMC running, and what it needs is
    here. Your carrier comes here once you open Carrier Management in the game.
    {#snippet keys()}<Key href={resolve('/build/haul')}>Open Haul</Key
      >{/snippet}
  </Nothing>
{:else}
  <dl class="figures">
    <div>
      <!-- Without a list it is Haul's figure of that name, as it opens from the menu: of
           every ticked build, by Haul's own sum (../haul/counted.ts). -->
      <dt>{list ? 'To buy on this list' : 'Still to buy'}</dt>
      <dd data-testid="map-to-buy">
        {view.toBuy ??
          (waits
            ? '…'
            : hauling.needs
              ? tonnes(hauling.needs.to_buy_t)
              : 'not known')}
      </dd>
    </div>
    {#if view.leaves}
      {@const left = Date.parse(view.leaves.at) - now.valueOf()}
      <div>
        <dt>{view.leaves.callsign} leaves in</dt>
        <dd data-testid="map-leaves-in">{left > 0 ? wait(left) : 'now'}</dd>
      </div>
    {:else if view.way}
      <div>
        <dt>The way</dt>
        <dd data-testid="map-way">{view.way}</dd>
      </div>
    {/if}
  </dl>

  {#if whose && (where.each.length > 1 || where.without.length > 0)}
    <details class="whose" data-testid="map-goes-by">
      <summary>Goes by <b>{whose}</b></summary>
      <WhosePlace
        {where}
        here={where.chosen?.system.id64 ?? null}
        onpick={() => {}}
      />
      <p class="quiet">
        {#if hauling.shopper}
          These stops are for {hauling.shopper.name}: the way begins {hauling
            .shopper.at
            ? 'where that commander was last seen'
            : 'at the first stop, as it is not known where that commander is'}.
        {:else}
          The way begins where this commander is, and a list in EDMC is theirs.
        {/if}
        The carriers and builds are of all your commanders.
      </p>
    </details>
  {/if}
  {#if failed.length}
    <p class="quiet" role="alert" data-testid="map-view-trouble">
      Just now this could not be read: {failed
        .map((one) => WHAT[one])
        .join(' and ')}.
      <button type="button" class="again" onclick={hauling.again}
        >Try again</button
      >
    </p>
  {/if}

  <section aria-labelledby="map-signs">
    <h2 id="map-signs">On the map</h2>
    <SignKey rows={view.rows} {off} {many} {onswitch} />
    {@render camera()}
  </section>

  <section aria-labelledby="map-next">
    <h2 id="map-next">Buy in this order</h2>
    {#if old}
      <p class="careful" role="status" data-buying-old>
        {old} <a href={haulHref}>Search again in Haul</a>
      </p>
    {/if}
    {#if view.next.length}
      <p class="quiet from" data-testid="map-list-from">
        {#if list?.from === 'haul'}
          Your search in Haul{hauling.shopper
            ? ` for ${hauling.shopper.name}`
            : ''} at {whenSearched(list.at, now)}.
        {:else if list}
          The list in EDMC{hauling.listOf ? ` of ${hauling.listOf}` : ''}, sent
          at {whenSearched(list.at, now)}.
        {/if}
      </p>
      <ol class="next">
        {#each view.next as row (row.key)}
          <SignedSystem {row} {picked} {onpick} />
        {/each}
        {@render then()}
      </ol>
      {#if list?.searched && buying?.left.length}
        <p class="quiet after" data-buying-left>
          Not at these stops: {buying.left
            .map((good) => `${good.name} ${tonnes(good.tonnes)}`)
            .join(', ')}.
        </p>
      {/if}
      {#if others}
        <p class="quiet after">
          {counted(others, 'other station')}
          {others === 1 ? 'sells' : 'sell'} some of it: under All layers.
        </p>
      {/if}
    {:else if !waits}
      <p class="quiet" data-testid="map-no-stops">
        {list
          ? `${counted(list.done, 'shop')} done: nothing is left to buy on this list.`
          : gone
            ? 'The stations from Haul are no longer kept in this tab.'
            : failed.includes('stops')
              ? 'Not known just now.'
              : 'No stops yet: Haul looks for where to buy what your builds need.'}
      </p>
      {#if view.then.length}<ol class="next after">{@render then()}</ol>{/if}
      <div class="look"><Key href={haulHref}>Where to buy</Key></div>
    {/if}
  </section>

  {#if view.all.length}
    <details class="all" data-testid="map-all-signs">
      <summary>Every carrier and build</summary>
      {#each view.all as part (part.id)}
        <h3>{part.name}</h3>
        <ol class="next">
          {#each part.systems as row (`${row.id64} ${row.name}`)}
            <SignedSystem {row} {picked} {onpick} />
          {/each}
        </ol>
      {/each}
    </details>
  {/if}
{/if}

<!-- eslint-enable svelte/no-navigation-without-resolve -->

<style>
  h2,
  h3 {
    margin: 0 0 0.45rem;
    font-size: 1.1rem;
    line-height: 1.2;
  }
  h3 {
    margin-top: 0.8rem;
    font-size: 0.9rem;
  }
  ol,
  dl,
  p {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .quiet,
  .careful {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .careful {
    margin-bottom: 0.4rem;
    color: var(--warn);
  }
  .from {
    margin: -0.25rem 0 0.4rem;
  }
  .after {
    margin-top: 0.4rem;
  }
  .figures {
    display: grid;
    grid-auto-columns: 1fr;
    grid-auto-flow: column;
    gap: 0.5rem;
  }
  .figures > div {
    padding: 0.45rem 0.7rem 0.4rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
  }
  dt {
    color: var(--text-muted);
    font-size: 0.76rem;
  }
  dd {
    margin: 0;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.15;
  }
  summary {
    min-height: 1.5rem;
    color: var(--text);
    font-size: 0.86rem;
    cursor: pointer;
  }
  .whose {
    margin-top: -0.7rem;
  }
  .whose b {
    color: var(--name);
  }
  .whose .quiet {
    margin-top: 0.4rem;
  }
  .again {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-hi);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  a {
    text-decoration: underline;
  }
  .look {
    margin-top: 0.5rem;
  }
  .next {
    display: grid;
    gap: 0.3rem;
  }
  button:focus-visible,
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
</style>
