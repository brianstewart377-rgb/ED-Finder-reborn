<script lang="ts">
  // The Map's panel for Exobiology: what is on board and where to sell it, the signs
  // on the map (each line of the key switches its own), where to go next, and all
  // that has a sign as lists, for the keyboard and for names with no room on the map.
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Sign from '$lib/galaxy-map/marks/Sign.svelte';
  import { figure } from '$lib/words/figures';
  import PlaceNotKnown from '$lib/features/last-seen/PlaceNotKnown.svelte';
  import WhosePlace from '$lib/features/last-seen/WhosePlace.svelte';
  import type { ExobiologyView, KeyRowId } from './exobiology-view';
  import type { createMyLife } from './my-life.svelte';
  import SignedSystem from './SignedSystem.svelte';
  import SignKey from './SignKey.svelte';

  /** How many systems a list shows, as the layers' lists do. */
  const LISTED = 50;

  let {
    view,
    life,
    off,
    picked,
    targetsGone,
    foundFor,
    camera,
    onswitch,
    onpick,
  }: {
    view: ExobiologyView;
    life: ReturnType<typeof createMyLife>;
    off: ReadonlySet<KeyRowId>;
    picked: string | null;
    /** They came for targets that this tab no longer has. */
    targetsGone: boolean;
    /** Whose targets these are, where that is not the one the page goes by. */
    foundFor: string | null;
    /** The keys that move the camera. */
    camera: Snippet;
    onswitch: (row: KeyRowId) => void;
    onpick: (id64: string) => void;
  } = $props();

  const failed = $derived(
    Object.entries(life.asked).flatMap(([what, stands]) =>
      stands === 'failed' ? [what as keyof typeof life.asked] : [],
    ),
  );
  const WHAT = {
    place: 'where you are',
    trip: 'your trip in EDMC',
    samples: 'your samples',
    selling: 'where to sell them',
    passed: 'the life you flew past',
  };
  /** Whose the samples and the circles are, where they have two commanders. */
  const whose = $derived(
    life.where.chosen?.commander ?? life.where.noPlace?.commander ?? null,
  );
  /** Of the lines that wait for the site. */
  const waits = (id: KeyRowId): boolean =>
    id === 'target'
      ? life.asked.trip === 'waiting'
      : id === 'passed'
        ? life.asked.passed === 'waiting'
        : id !== 'rings' && life.asked.samples === 'waiting';
  const many = (id: KeyRowId): string => (waits(id) ? '…' : 'not known');
</script>

{#if life.visitor === 'checking'}
  <p class="quiet" role="status">Checking your sign-in…</p>
{:else if life.visitor === 'not-checked'}
  <p class="quiet" role="alert">
    Your sign-in could not be checked.
    <button type="button" class="again" onclick={() => void auth.bootstrap()}
      >Try again</button
    >
  </p>
{:else if life.visitor === 'signed-out'}
  <Nothing
    title="Sign in to see your exobiology here"
    data-testid="map-view-signed-out"
  >
    Your targets, what you flew past, what is on board and where to sell it, all
    on the map. Without an account the map has its layers.
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{:else}
  <dl class="figures">
    <div>
      <dt>Samples on board</dt>
      <dd data-testid="map-aboard">
        {life.asked.samples === 'failed' ? 'not known' : view.aboard}
      </dd>
      {#if life.aboardOn}<dd class="when" data-testid="map-aboard-on">
          {life.aboardOn}
        </dd>{/if}
    </div>
    {#if view.buyer || life.asked.selling !== 'there'}
      <div>
        <dt><Sign of="sell" size={14} /> Nearest place to sell</dt>
        <dd data-testid="map-buyer">
          {view.buyer ?? (life.asked.selling === 'waiting' ? '…' : 'not known')}
        </dd>
      </div>
    {/if}
  </dl>

  {#if whose}
    <details class="whose" data-testid="map-goes-by">
      <summary>Goes by <b>{whose}</b></summary>
      <WhosePlace
        where={life.where}
        here={life.where.chosen?.system.id64 ?? null}
        onpick={() => {}}
      />
      <p class="quiet">
        Samples, circles and ways are this commander’s. Life flown past is of
        all your commanders.
      </p>
    </details>
  {/if}
  <PlaceNotKnown where={life.where} />
  {#if failed.length}
    <p class="quiet" role="alert" data-testid="map-view-trouble">
      Just now this could not be read: {failed
        .map((one) => WHAT[one])
        .join(' and ')}.
      <button type="button" class="again" onclick={life.again}>Try again</button
      >
    </p>
  {/if}

  <section aria-labelledby="map-signs">
    <h2 id="map-signs">On the map</h2>
    <SignKey rows={view.rows} {off} {many} {onswitch} />
    {@render camera()}
  </section>

  <section aria-labelledby="map-next">
    <h2 id="map-next">Go to next</h2>
    {#if view.before}<p class="quiet" data-testid="map-trip-first">
        Your trip goes to <strong>{view.before}</strong>{view.next.length
          ? ' first'
          : ''}.
      </p>{/if}
    {#if life.asked.trip === 'waiting'}
      <p class="quiet" role="status">Looking up your trip in EDMC…</p>
    {:else if view.next.length}
      {#if foundFor}<p class="quiet" data-testid="map-found-for">
          Found for {foundFor}.
        </p>{/if}
      <ol class="next">
        {#each view.next as row (row.id64)}<SignedSystem
            {row}
            {picked}
            {onpick}
          />{/each}
      </ol>
    {:else}
      <p class="quiet" data-testid="map-no-targets">
        {targetsGone
          ? 'Those targets are no longer kept in this tab.'
          : 'No targets yet: Exobiology looks for them near you.'}
      </p>
      <div class="look">
        <Key href={resolve('/exobiology')}
          >{targetsGone ? 'Look for them again' : 'Look for targets'}</Key
        >
      </div>
    {/if}
  </section>

  {#if view.all.length}
    <details class="all" data-testid="map-all-signs">
      <summary>Every system with a sign</summary>
      {#each view.all as part (part.id)}
        <h3>{part.name}</h3>
        <ol class="next">
          {#each part.systems.slice(0, LISTED) as row (row.id64)}
            <SignedSystem {row} {picked} {onpick} />
          {/each}
        </ol>
        {#if part.systems.length > LISTED}<p class="quiet">
            The first {LISTED} of {figure(part.systems.length)}.
          </p>{/if}
      {/each}
    </details>
  {/if}
{/if}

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
  ul,
  ol,
  dl,
  p {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  strong {
    color: var(--name);
    font-weight: 600;
  }
  .quiet {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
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
    display: flex;
    align-items: center;
    gap: 0.3rem;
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
  dd.when {
    color: var(--text-muted);
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 400;
    line-height: 1.35;
  }
  summary {
    min-height: 1.5rem;
    color: var(--text);
    font-size: 0.86rem;
    cursor: pointer;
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
