<script lang="ts">
  // About how many people a system has once its ports are full, and which port
  // brings most of them. A range, never one number: population.ts says why.
  import Term from '$lib/features/explore/Term.svelte';
  import {
    GROWTH_WORDS,
    PEOPLE_HELP,
    peopleRange,
    partWords,
    type SystemPeople,
  } from './population';

  let {
    people,
    before = null,
    name,
    onsite,
  }: {
    people: SystemPeople;
    /** The plan as it is, to set a worked-out layout beside. */
    before?: SystemPeople | null;
    /** What to call a port: "Dodecahedron on A 1". */
    name: (siteId: string) => string;
    /** Opens the port's card. */
    onsite?: (siteId: string) => void;
  } = $props();

  const first = $derived(people.ports.at(0));
  /** Said when other ports hold as many as the first: none then has most. */
  const asMany = $derived(
    people.ports.filter((port) => port.people === first?.people).length - 1,
  );
  const asManyWords = $derived(
    asMany < 1
      ? ''
      : asMany === 1
        ? ', and 1 other port as many'
        : `, and ${asMany} other ports as many each`,
  );
</script>

<div class="people" data-plan-people>
  {#if first}
    <p class="people-line">
      <Term label="People when full" help={PEOPLE_HELP} />
      <strong data-plan-people-range>About {peopleRange(people.total)}</strong>
      {#if before}<small data-plan-people-before
          >{before.ports.length
            ? `Your plan now: ${peopleRange(before.total)}`
            : 'Your plan now: no port counted'}</small
        >{/if}
    </p>
    {#if people.ports.length > 1}<p data-plan-people-most>
        {#if onsite}<button
            type="button"
            class="people-port"
            onclick={() => onsite(first.site_id)}>{name(first.site_id)}</button
          >{:else}{name(first.site_id)}{/if}
        has {partWords(first.people!, people.total)} of them{asManyWords}.
      </p>{/if}
    <p class="plan-muted">{GROWTH_WORDS}</p>
    {#if people.few.length}<p class="plan-muted" data-plan-people-few>
        Less sure than most. {people.few.join(' ')}
      </p>{/if}
  {/if}
  {#if people.leftOut}<p class="plan-muted" data-plan-people-left-out>
      {people.leftOut === 1 ? '1 port is' : `${people.leftOut} ports are`} not counted:
      on no body yet, or on one of a kind Plan does not know.
    </p>{/if}
</div>

<style>
  .people {
    display: grid;
    gap: 0.25rem;
    font-size: 0.85rem;
  }
  .people p {
    margin: 0;
  }
  .people-line {
    display: grid;
    justify-items: start;
    gap: 0.05rem;
  }
  .people-line strong {
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }
  .people-line small {
    color: var(--text-muted);
  }
  .people-port {
    width: auto;
    min-height: 1.5rem;
    padding: 0 0.5rem;
    font-size: 0.8rem;
  }
</style>
