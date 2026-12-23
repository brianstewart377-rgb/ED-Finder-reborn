<script lang="ts">
  // What Find advised for this system, said on its plan until the member takes
  // it away. Nothing goes into the plan by it: one button shows the body, the
  // other opens the solver's panel with the port and its economy filled in.
  import { X } from '@lucide/svelte';
  import type { PlanBodiesV1 } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { adviceWords, type FindAdvice } from './find-advice';
  import { shortBodyName, type PlannerLocation } from './locations';
  import { locationSlots, type PlannerModel } from './model';
  import { PROPOSE_NAME } from './propose';

  let {
    advice,
    model,
    bodies,
    locations,
    systemName,
    onbody,
    onsolve,
    onclose,
  }: {
    advice: FindAdvice;
    model: PlannerModel;
    bodies: PlanBodiesV1;
    locations: readonly PlannerLocation[];
    systemName: string;
    onbody: (ref: string) => void;
    onsolve: () => void;
    onclose: () => void;
  } = $props();

  // A body this system does not have (any more) is not spoken of.
  const place = $derived(
    locations.find((location) => location.body_ref === advice.body) ?? null,
  );
  const short = $derived(place ? shortBodyName(place.name, systemName) : '');
  const where = $derived(
    place && short !== place.name ? `body ${short}` : short,
  );
  const slots = $derived(locationSlots(model, bodies, advice.body));
  // The solver never guesses orbital slots: with none counted it can only
  // found a port on the ground, and with no ground either, none at all.
  const orbitUnknown = $derived(slots?.orbital_slots == null);
  const hasPort = $derived(
    model.sites.some((site) => site.body_ref === advice.body),
  );
  const canSolve = $derived(
    hasPort ||
      (slots?.orbital_slots ?? 0) > 0 ||
      (place?.is_landable === true && (slots?.surface_slots ?? 0) > 0),
  );
</script>

{#if place}
  <section class="plan-pane" aria-label="From Find" data-from-find={place.name}>
    <div class="says">
      <p><strong>From Find:</strong> {adviceWords(advice, where)}.</p>
      {#if orbitUnknown}
        <p class="note" data-from-find-orbit>
          {canSolve
            ? 'Its orbital slots are not counted yet, so a port in orbit cannot be worked out.'
            : 'Count its orbital slots in the game and type them on its card: then this can be worked out.'}
        </p>
      {/if}
    </div>
    <div class="keys">
      <Key onclick={() => onbody(advice.body)} data-from-find-body
        >Show {where}</Key
      >
      {#if canSolve}
        <Key onclick={onsolve} data-from-find-solve>{PROPOSE_NAME}</Key>
      {/if}
    </div>
    <button
      type="button"
      class="away"
      aria-label="Take away what Find said"
      title="Take this away"
      onclick={onclose}><X aria-hidden="true" size={18} /></button
    >
  </section>
{/if}

<style>
  section {
    display: grid;
    grid-template: 'says keys away' auto / minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.9rem;
    padding: 0.7rem 0.8rem 0.7rem 1.1rem;
  }
  p {
    margin: 0;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .says {
    grid-area: says;
  }
  .note {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .keys {
    grid-area: keys;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .away {
    grid-area: away;
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .away:is(:hover, :focus-visible) {
    border-color: var(--accent);
    color: var(--text);
  }
  /* On a phone the keys go under the words, and the cross stays at the top. */
  @media (max-width: 700px) {
    section {
      grid-template: 'says away' auto 'keys keys' auto / minmax(0, 1fr) auto;
    }
    .away {
      align-self: start;
    }
  }
</style>
