<script lang="ts">
  // "Known by name only", the first list of Not reported: systems that have a name and
  // an exact place on record, and no star and no planet. So they can be flown like the
  // targets: a distance, a good order, a trip, an evening. One that they have come to
  // since is off the list with nothing pressed.
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { ExobiologyUnreported } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import SystemName from '$lib/components/kit/SystemName.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { lightYears } from '$lib/features/haul/haul';
  import type { Seen } from '$lib/features/last-seen/last-seen';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import FlyTonight from '$lib/features/trips-ahead/FlyTonight.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { apart } from '$lib/spatial/apart';
  import { FIRST_ROWS, wayWords, type Marks } from './exobiology';
  import {
    IN_ORDER,
    inGoodOrder,
    leg,
    LEAST_IN_ORDER,
    legsOf,
    type GoodOrder,
  } from './good-order';
  import {
    asStop,
    inAll,
    NOBODY_THERE,
    starOnCard,
    whatIsListed,
    WHY_THESE,
    type KnownSystem,
  } from './known-by-name';
  import { markSystem } from './system-marks';

  let {
    answer,
    known,
    here,
    rangeLy,
    commander,
    marks,
    showMarked,
  }: {
    answer: ExobiologyUnreported;
    known: NonNullable<ExobiologyUnreported['by_name']>;
    /** Where they are now; null where the list is from a place they typed. */
    here: Seen | null;
    /** How far they jump, where that is known. */
    rangeLy: number | null;
    /** Whose EDMC it is for. */
    commander: string | null;
    marks: Marks;
    showMarked: boolean;
  } = $props();

  const trips = createTripChanges();
  /** Those that they have come to since it was looked for. */
  const been = new SvelteSet<string>();
  $effect(() => {
    if (here) been.add(here.system.id64);
  });
  let everyRow = $state(false);
  let order = $state.raw<GoodOrder | null>(null);

  /** From where they are now, or else from where it was looked for. */
  const from = $derived(
    here?.place
      ? { ...here.system, place: here.place }
      : { ...answer.start, place: answer.places?.[answer.start.id64] ?? null },
  );
  const places = $derived({
    ...answer.places,
    ...(from.place ? { [from.id64]: from.place } : {}),
  });
  const left = $derived(
    known.systems.filter(({ id64 }) => !marks[id64] && !been.has(id64)),
  );
  const inTheirOrder = $derived.by(() => {
    const at = new Map(order?.systems.map((id64, place) => [id64, place]));
    const placeOf = ({ id64 }: KnownSystem) => at.get(id64) ?? IN_ORDER;
    return left.toSorted((one, other) => placeOf(one) - placeOf(other));
  });
  const listed = $derived([
    ...inTheirOrder,
    ...(showMarked ? known.systems.filter(({ id64 }) => marks[id64]) : []),
  ]);
  const rows = $derived(everyRow ? listed : listed.slice(0, FIRST_ROWS));
  /** Those of the good order, or else those on the screen. */
  const these = $derived(
    rows.filter(
      ({ id64 }) =>
        left.some((one) => one.id64 === id64) &&
        (!order || order.systems.includes(id64)),
    ),
  );
  const canOrder = $derived(
    rangeLy !== null && from.place !== null && left.length >= LEAST_IN_ORDER,
  );
  const search = $derived({
    places,
    start: { id64: from.id64, name: from.name },
    jump_range_ly: rangeLy ?? 0,
  });
  const legs = $derived(
    order &&
      legsOf(
        search,
        order.systems.filter((id64) => left.some((one) => one.id64 === id64)),
      ),
  );

  function putInOrder(): void {
    order = order
      ? null
      : inGoodOrder(
          search,
          left.map(({ id64 }) => id64),
        );
  }

  /** How far it is: in a good order from the one before it, else from where they are. */
  function wayTo({ id64, distance_ly }: KnownSystem): string {
    const place = places[id64];
    const next = legs?.get(id64);
    if (next)
      return wayWords(next, false, {
        from: legs?.keys().next().value === id64 ? '' : 'the one before',
      });
    if (!from.place || !place) return lightYears(distance_ly);
    return rangeLy === null
      ? lightYears(apart(from.place, place))
      : wayWords(leg(from.place, place, rangeLy), false, {
          from: legs ? from.name : '',
        });
  }

  let list = $state<HTMLUListElement>();
  /** The key goes with its system: the same key of the next one has the focus. */
  async function mark(id64: string, as: 'done' | 'skip'): Promise<void> {
    const at = rows.findIndex((one) => one.id64 === id64);
    markSystem(id64, as);
    await tick();
    const keys = list?.querySelectorAll<HTMLElement>(`[data-mark="${as}"]`);
    keys?.[Math.min(at, keys.length - 1)]?.focus({ preventScroll: true });
  }
</script>

<div class="summary" data-testid="exo-by-name-total">
  <h2>{inAll(known, answer.start.name)}</h2>
  {#if known.total > 0}
    <p>
      No star and no planet of them is on record.
      <Term label="Somebody may still have been there" help={NOBODY_THERE} />.
      Their place is exact, so you can fly straight there.
    </p>
    <ol class="steps">
      <li>Jump in and honk.</li>
      <li>Is it the star its card says? Scan every planet.</li>
      <li>Another star? Move on.</li>
    </ol>
    <p>
      Of the best, <Term label="about 1 in 12" help={WHY_THESE} /> has a planet where
      Stratum can grow. They are at the top.
    </p>
    {#if whatIsListed(known)}<p data-testid="exo-by-name-listed">
        {whatIsListed(known)}
      </p>{/if}
  {/if}
</div>
{#if known.systems.length > 0 && left.length === 0}
  <p class="done" data-testid="exo-by-name-done">
    None of those listed is left. Fly on, and look from there.
  </p>
{/if}
{#if listed.length > 0}
  <div class="route">
    {#if canOrder}
      <Key onclick={putInOrder} data-testid="exo-by-name-order"
        >{order
          ? 'As they were'
          : `First ${Math.min(IN_ORDER, left.length)} with the fewest jumps`}</Key
      >
    {/if}
    {#if these.length > 0}
      <AddToTrip
        stops={these.map(asStop)}
        words={these.length === 1
          ? 'Add it to trip'
          : `Add these ${these.length} to trip`}
        {trips}
        called="Not reported"
      />
      <FlyTonight
        stops={these.map(asStop)}
        called="Not reported"
        {commander}
        {places}
        start={from.place}
        {rangeLy}
      />
    {/if}
    <span role="status"
      >{#if order}{order.systems.length} stops, {order.after} jumps{order.after <
        order.before
          ? `. As they were it is ${order.before}`
          : ''}.{/if}</span
    >
  </div>
  <FoundList
    bind:element={list}
    aria-label={`Systems known by name only, ${order ? 'the way with the fewest jumps' : 'the best to go to first'}`}
    data-testid="exo-by-name"
  >
    {#each rows as system (system.id64)}
      {@const { id64, name } = system}
      <li>
        <div
          class={['one', 'kit-tile', { faded: marks[id64] }]}
          data-testid="exo-by-name-row"
        >
          <SystemName {name} level={3} />
          <p>{wayTo(system)}</p>
          {#if starOnCard(system)}<p class="star">{starOnCard(system)}</p>{/if}
          <div class="keys">
            {#if marks[id64]}
              <Key
                aria-label={`Put back ${name}`}
                onclick={() => markSystem(id64, null)}>Put back</Key
              >
            {:else}
              <Key
                aria-label={`Done with ${name}`}
                data-mark="done"
                onclick={() => void mark(id64, 'done')}>Done</Key
              >
              <Key
                aria-label={`Skip ${name}`}
                data-mark="skip"
                onclick={() => void mark(id64, 'skip')}>Skip</Key
              >
              <AddToTrip
                stops={[asStop(system)]}
                about={name}
                {trips}
                called="Not reported"
              />
            {/if}
          </div>
        </div>
      </li>
    {/each}
  </FoundList>
  {#if rows.length < listed.length}
    <div class="more">
      <Key onclick={() => (everyRow = true)} data-testid="exo-by-name-every"
        >Show all {listed.length} systems</Key
      >
    </div>
  {/if}
{/if}

<style>
  .summary {
    margin-bottom: 0.7rem;
    padding-inline: 0.35rem;
  }
  h2 {
    margin: 0 0 0.2rem;
    font-size: 1.25rem;
    line-height: 1.2;
  }
  .summary p,
  .done {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.6;
  }
  .done {
    padding-inline: 0.35rem;
  }
  .route {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    margin: 0 0.35rem 0.8rem;
    font-size: 0.85rem;
  }
  .one {
    height: 100%;
    padding: 0.65rem 0.8rem 0.75rem;
  }
  .one p {
    margin: 0.1rem 0 0.5rem;
    color: var(--text-on-plate);
    font-size: 0.85rem;
    line-height: 1.4;
  }
  .one .star {
    color: var(--name);
    font-weight: 600;
  }
  .steps {
    margin: 0.2rem 0;
    padding-left: 1.3rem;
    font-size: 0.88rem;
    list-style: decimal;
    line-height: 1.6;
  }
  .one.faded {
    --name: var(--text-on-plate);
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .keys :global(.kit-key) {
    min-height: 2rem;
    padding-inline: 0.6rem;
  }
  .more {
    margin-top: 0.8rem;
    padding-inline: 0.35rem;
  }
</style>
