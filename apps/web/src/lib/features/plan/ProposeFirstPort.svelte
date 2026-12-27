<script lang="ts">
  // The first question on a plan with nothing in it: which port, where. The
  // solver builds around the system's first port, and only the member knows
  // where the game put it. Its answer is the plan's first build. What each kind
  // takes to build stands beside it: a starport is three times an outpost and
  // more, and nothing else can be claimed until it is finished.
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getPlanCargoFigures,
    type PlanBodiesV1,
    type PlanFacilityV1,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import { tonnes } from '$lib/features/haul/haul';
  import { tripsPhrase, type Ships } from './cargo';
  import { facilityName } from './facility-names';
  import { locationLabel, type PlannerLocation } from './locations';
  import { firstPortsFor } from './propose';

  let {
    facilities,
    locations,
    bodies,
    systemName,
    ships,
    onadd,
  }: {
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    bodies: PlanBodiesV1;
    systemName: string;
    /** What Haul knows of the member's ships; null where it is nothing. */
    ships: Ships | null;
    /** Puts the port in the plan; false when it could not be added. */
    onadd: (facility: PlanFacilityV1, bodyRef: string) => boolean;
  } = $props();

  let bodyRef = $state('');
  let portId = $state('');
  const places = $derived(
    locations.filter(
      (location) =>
        location.kind === 'body' &&
        firstPortsFor(facilities, location).length > 0,
    ),
  );
  const place = $derived(places.find((item) => item.body_ref === bodyRef));
  const ports = $derived(place ? firstPortsFor(facilities, place) : []);
  const port = $derived(ports.find((item) => item.id === portId));

  // The site's own file, the same for everybody: also Haul's and Plan's.
  const figures = createQuery(() => ({
    queryKey: ['ed-finder', 'plan-cargo-figures'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getPlanCargoFigures(signal),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  }));
  /** What it takes as the first port of a system, which is more than later. */
  const takes = (id: string): number | null => {
    const goods = figures.data?.facilities[id]?.first_port;
    return goods
      ? Object.values(goods).reduce((sum, amount) => sum + amount, 0)
      : null;
  };
  const load = $derived(port ? takes(port.id) : null);
  const trips = $derived(load === null ? null : tripsPhrase(load, ships));

  const kindOf = (item: PlanFacilityV1): string => {
    const name = facilityName(item, facilities);
    const where = item.allowed_location.includes('surface')
      ? 'on the ground'
      : 'in orbit';
    const toBring = takes(item.id);
    return [
      name,
      name.endsWith(where) ? null : where,
      toBring === null ? null : tonnes(toBring),
    ]
      .filter(Boolean)
      .join(', ');
  };
</script>

<form
  class="propose-first"
  data-testid="plan-propose-first"
  onsubmit={(event) => {
    event.preventDefault();
    if (port && place) onadd(port, place.body_ref);
  }}
>
  <h3>First, which port starts the system?</h3>
  <Select
    label="Where is it?"
    bind:value={bodyRef}
    options={[
      { value: '', text: 'Choose a body…' },
      ...places.map((item) => ({
        value: item.body_ref,
        text: locationLabel(item.body_ref, locations, bodies, systemName),
      })),
    ]}
  />
  <p>The game has chosen the place: look for the flag in its system map.</p>
  <Select
    label="What kind of port?"
    bind:value={portId}
    disabled={!place}
    options={[
      { value: '', text: 'Choose a port…' },
      ...ports.map((item) => ({
        value: item.id,
        text: kindOf(item),
      })),
    ]}
  />
  {#if trips}<p data-first-port-trips>{tonnes(load ?? 0)} is {trips}.</p>{/if}
  <Key type="submit" kind="main" disabled={!port}>Next</Key>
</form>

<style>
  .propose-first {
    display: grid;
    gap: 1rem;
  }
  p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  h3 {
    margin: 0;
    font-family: var(--font-hud);
    font-size: 1.15rem;
  }
</style>
