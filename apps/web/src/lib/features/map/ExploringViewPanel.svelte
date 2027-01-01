<script lang="ts">
  // The Map's panel for Exploring: which days, how far they flew and what they found
  // first, the signs on the map (each line of the key switches its own), what is worth
  // going back for, and all that has a sign as lists, for the keyboard.
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import WhosePlace from '$lib/features/last-seen/WhosePlace.svelte';
  import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import { figure } from '$lib/words/figures';
  import {
    daysInWords,
    isYear,
    THIRTY_DAYS,
    type ExploringRowId,
    type ExploringView,
  } from './exploring-view';
  import type { createMyExploring } from './my-exploring.svelte';
  import SignedSystem from './SignedSystem.svelte';
  import SignKey from './SignKey.svelte';

  const LISTED = 50;

  let {
    view,
    flown,
    where,
    visitor,
    span,
    off,
    picked,
    camera,
    onspan,
    onswitch,
    onpick,
  }: {
    view: ExploringView;
    flown: ReturnType<typeof createMyExploring>;
    where: LastSeen;
    /** Why nobody is signed in: that is being checked, could not be, or nobody is. */
    visitor: 'checking' | 'not-checked' | 'signed-out' | null;
    /** "30-days", a year, or the number of a trip. */
    span: string;
    off: ReadonlySet<ExploringRowId>;
    picked: string | null;
    camera: Snippet;
    onspan: (span: string) => void;
    onswitch: (row: ExploringRowId) => void;
    onpick: (id64: string) => void;
  } = $props();

  type Kind = 'days' | 'trip' | 'year';
  const kind = $derived<Kind>(
    span === THIRTY_DAYS ? 'days' : isYear(span) ? 'year' : 'trip',
  );
  const years = $derived([
    ...new Set([...(isYear(span) ? [Number(span)] : []), ...flown.years]),
  ]);
  const options = $derived([
    { value: 'days' as const, text: '30 days' },
    ...(flown.trips.length || kind === 'trip'
      ? [{ value: 'trip' as const, text: 'A trip' }]
      : []),
    ...(years.length ? [{ value: 'year' as const, text: 'A year' }] : []),
  ]);
  function turnTo(to: Kind): void {
    onspan(
      to === 'days'
        ? THIRTY_DAYS
        : to === 'trip'
          ? flown.trips[0].trip_id
          : String(years[0]),
    );
  }
  const whose = $derived(
    where.chosen?.commander ?? where.noPlace?.commander ?? null,
  );
  /** A trip that their other commander flew. */
  const flownBy = $derived(
    flown.commander && where.whose && flown.commander !== where.whose
      ? where.named(flown.commander)
      : null,
  );
  const empty = $derived(flown.found !== null && flown.found.jumps === 0);
  /** There is nothing left, and nothing of it is unknown or switched off. */
  const sure = $derived.by(() => {
    const { unfinished, worth } = flown.found ?? {};
    return (
      !off.has('map-it') &&
      !off.has('unfinished') &&
      worth?.planets === 0 &&
      unfinished?.systems === 0 &&
      unfinished.not_counted + unfinished.not_looked_up === 0
    );
  });
  /** Of the rare stars and the nebulae there is no number while they are on their way. */
  const many = (row: ExploringRowId): string =>
    flown.asking || (!flown.failed && (row === 'rare' || row === 'nebulae'))
      ? '…'
      : 'not known';
</script>

{#if visitor === 'checking'}
  <p class="quiet" role="status">Checking your sign-in…</p>
{:else if visitor === 'not-checked'}
  <p class="quiet" role="alert">
    Your sign-in could not be checked.
    <button type="button" class="again" onclick={() => void auth.bootstrap()}
      >Try again</button
    >
  </p>
{:else if visitor === 'signed-out'}
  <Nothing
    title="Sign in to see where you flew"
    data-testid="map-view-signed-out"
  >
    The way you flew, what you found first, and what is worth going back for.
    Without an account the map has its layers.
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{:else}
  <div class="span">
    <Switch label="Which days" {options} value={kind} onchange={turnTo} />
    {#if kind === 'trip' && flown.trips.length}
      <Select
        label="Which trip"
        bind:value={() => span, onspan}
        options={flown.trips.map((one) => ({
          value: one.trip_id,
          text: `${one.name}, ${one.last_day ? daysInWords(one.first_day, one.last_day) : 'still going'}`,
        }))}
      />
    {:else if kind === 'year' && years.length > 1}
      <Select
        label="Which year"
        bind:value={() => span, onspan}
        options={years.map((one) => ({
          value: String(one),
          text: String(one),
        }))}
      />
    {/if}
  </div>

  {#if whose && (where.each.length > 1 || where.without.length > 0)}
    <details class="whose" data-testid="map-goes-by">
      <summary>Goes by <b>{whose}</b></summary>
      <WhosePlace
        {where}
        here={where.chosen?.system.id64 ?? null}
        onpick={() => {}}
      />
      <p class="quiet">
        The way and what was found first are this commander’s. A system or
        planet that your other one finished is not listed to go back to.
      </p>
    </details>
  {/if}
  {#if flownBy}<p class="quiet" data-testid="map-flown-by">
      {flownBy} flew this trip.
    </p>{/if}

  {#if flown.failed}
    <p class="quiet" role="alert" data-testid="map-view-trouble">
      {flown.why ?? 'Just now your journals could not be read.'}
      <button type="button" class="again" onclick={flown.again}
        >Try again</button
      >
    </p>
  {/if}
  {#if flown.nothing}
    <Nothing title="No journals here yet" data-testid="map-no-journals">
      In EDMC, press Send past journals in the ED-Finder plugin once, or upload
      them yourself.
      {#snippet keys()}<a href={resolve('/account')}>Upload journals</a
        >{/snippet}
    </Nothing>
  {:else}
    <dl class="figures">
      <div>
        <dt>Light years</dt>
        <dd data-testid="map-light-years">
          {flown.failed ? 'not known' : view.lightYears}
        </dd>
      </div>
      <div>
        <dt>Bodies found first</dt>
        <dd data-testid="map-firsts">
          {flown.failed ? 'not known' : view.firsts}
        </dd>
      </div>
    </dl>
    <div class="said">
      {#if flown.asking}<p class="quiet" role="status">
          Reading your journals…
        </p>
      {:else if empty}<p class="quiet" role="status" data-testid="map-no-jumps">
          Your journals have no jump from {view.days}.
        </p>
      {:else if flown.readTo}<p class="quiet" data-testid="map-read-to">
          Your journals up to {flown.readTo}.
        </p>{/if}
      {#if flown.silent}<p class="careful" data-testid="map-not-sent">
          {flown.silent}
        </p>{/if}
    </div>

    <section aria-labelledby="map-signs">
      <h2 id="map-signs">On the map</h2>
      <SignKey rows={view.rows} {off} {many} {onswitch} />
      {@render camera()}
    </section>

    {#if view.next.length}
      <section aria-labelledby="map-next">
        <h2 id="map-next">Worth going back for</h2>
        <ol class="next">
          {#each view.next as row (row.id64)}
            <SignedSystem {row} {picked} {onpick} />
          {/each}
        </ol>
      </section>
    {:else if flown.found && !empty}
      <section aria-labelledby="map-next">
        <h2 id="map-next">Worth going back for</h2>
        <p class="quiet" data-testid="map-nothing-left">
          {sure
            ? 'Nothing: you left no system half scanned, and no planet that is worth a map.'
            : 'Nothing that is on the map. The lines above say what is not.'}
        </p>
      </section>
    {/if}

    {#if view.rare.length}
      <section aria-labelledby="map-rare">
        <h2 id="map-rare">Nearest rare stars and worlds</h2>
        <ol class="next" data-testid="map-nearest-rare">
          {#each view.rare as row (row.sign)}
            <SignedSystem {row} {picked} {onpick} />
          {/each}
        </ol>
      </section>
    {/if}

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
  ol,
  dl,
  p {
    margin: 0;
    padding: 0;
    list-style: none;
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
  .span {
    display: grid;
    gap: 0.5rem;
  }
  .said {
    display: grid;
    gap: 0.35rem;
    margin-top: -0.7rem;
  }
  .careful {
    color: var(--warn);
    font-size: 0.8rem;
    line-height: 1.45;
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
