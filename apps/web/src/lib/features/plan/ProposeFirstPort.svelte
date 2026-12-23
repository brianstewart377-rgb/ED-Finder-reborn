<script lang="ts">
  // The first question on a plan with nothing in it: which port, where. The
  // solver builds around the system's first port, and only the member knows
  // where the game put it. Its answer is the plan's first build.
  import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import { facilityName } from './facility-names';
  import { locationLabel, type PlannerLocation } from './locations';
  import { firstPortsFor } from './propose';

  let {
    facilities,
    locations,
    bodies,
    systemName,
    onadd,
  }: {
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    bodies: PlanBodiesV1;
    systemName: string;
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
  <Select
    label="What kind of port?"
    bind:value={portId}
    disabled={!place}
    options={[
      { value: '', text: 'Choose a port…' },
      ...ports.map((item) => ({
        value: item.id,
        text: `${facilityName(item, facilities)}, ${item.allowed_location.includes('surface') ? 'on the ground' : 'in orbit'}`,
      })),
    ]}
  />
  <Key type="submit" kind="main" disabled={!port}>Next</Key>
</form>

<style>
  .propose-first {
    display: grid;
    gap: 1rem;
  }
  h3 {
    margin: 0;
    font-family: var(--font-hud);
    font-size: 1.15rem;
  }
</style>
