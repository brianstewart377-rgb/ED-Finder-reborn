<script lang="ts">
  // One of the next best: first what makes it another choice than the first.
  import Key from '$lib/components/kit/Key.svelte';
  import SystemName from '$lib/components/kit/SystemName.svelte';
  import { ago } from '$lib/words/ago';
  import { counted, figure } from '$lib/words/figures';
  import type { HelpTile } from './help-words';
  import { jumpsTo, type Trip } from './order';
  import RingedPlanet from './RingedPlanet.svelte';
  import { isFloor } from './sum';
  import {
    bigMerits,
    holdOf,
    lsWords,
    mayPayLess,
    padWords,
    PLAYERS_REPORT,
  } from './words';

  let {
    trip,
    number,
    label,
    first,
    here,
    rangeLy,
    now,
    help,
    onfirst,
    onnot,
  }: {
    trip: Trip;
    number: number;
    label: string;
    first: Trip;
    here: string | null;
    rangeLy: number;
    now: number;
    /** Where it is for the power. */
    help?: HelpTile;
    onfirst: () => void;
    onnot: () => void;
  } = $props();

  const system = $derived(trip.mine.system);
  const main = $derived(trip.load.goods[0]);
  const big = $derived(bigMerits(trip));
  const against = $derived.by((): string => {
    if (trip.free) return `Sold in ${trip.free.system.name}, which is free.`;
    const less = mayPayLess(trip);
    if (less) return `${less}.`;
    // Beside two ends, or what nobody has measured, there is nothing to count by.
    if (first.merits[0] !== first.merits[1] || isFloor(first.rates)) return '';
    const more = trip.merits[0] - first.merits[0];
    return more === 0
      ? 'As many as the first.'
      : `${figure(Math.abs(more))} ${more < 0 ? 'fewer' : 'more'} than the first.`;
  });
</script>

<li data-testid="next-mine">
  <div class="kit-tile next-mine">
    <p class="label">{label}</p>
    <div class="top">
      <span class="art"><RingedPlanet type={trip.ring.type} {number} /></span>
      <div class="who">
        <SystemName name={system.name} level={3} />
        <p>
          {system.id64 === here
            ? 'You are here'
            : `${counted(jumpsTo(trip.mine.distance_ly, rangeLy), 'jump')} · ${figure(trip.mine.distance_ly, 1)} ly`}
          · {trip.mine.state}
        </p>
      </div>
    </div>
    <div class="screen">
      {#if help}
        {#if help.way !== null}<p class="big">
            <strong>{figure(help.way)}%</strong> of the way
          </p>
        {:else if help.week && help.week.done + help.week.against === 0}<p>
            Nobody has touched it this week.
          </p>
        {:else if help.week}<p class="big">
            <strong>{figure(help.week.done)}</strong> points for it,
            <strong class:bad={help.week.against > help.week.done}
              >{figure(help.week.against)}</strong
            > against
          </p>{/if}
        <p>{help.short}</p>
        {#if trip.free}<p>
            Sold in {trip.free.system.name}, which is free.
          </p>{/if}
        {#if help.merits}<p>
            {isFloor(trip.rates) && !trip.load.holds
              ? 'What a full hold gives is not measured.'
              : `A full hold: ${holdOf(trip)} merits.`}
          </p>{/if}
      {:else}<p class="big">
          {big[0]}<strong>{big[1]}</strong>{big[2]}
        </p>
        {#if against}<p>{against}</p>{/if}
        {#if isFloor(trip.rates)}<p>Not measured. {PLAYERS_REPORT}</p>{/if}{/if}
      <p>
        {trip.load.goods.map(({ name }) => name).join(', ')}{trip.load.core
          ? ', core'
          : ''}{trip.orElse?.load.core ? ', laser or core' : ''}
      </p>
      <p class:care={!trip.load.holds}>
        {trip.port.name}: wants {figure(main.wanted)} t{trip.load.holds
          ? ''
          : main.taken < main.tons
            ? `, and you bring ${figure(main.tons)} t`
            : ', so the price drops'}
      </p>
      <p class:care={trip.old}>
        Price seen {ago(trip.port.seen_at, now)} · {padWords(
          trip.port,
        ).toLowerCase()}, {lsWords(trip.port.arrival_ls)}
      </p>
    </div>
    <div class="acts">
      <Key onclick={onfirst} aria-label={`Make it the first: ${system.name}`}
        >Make it the first</Key
      ><Key onclick={onnot} aria-label={`Not this one: ${system.name}`}
        >Not this one</Key
      >
    </div>
  </div>
</li>

<style>
  .next-mine {
    display: grid;
    grid-template-rows: auto auto 1fr auto;
    gap: 0.5rem;
    height: 100%;
    padding: 0.7rem 0.75rem 0.75rem;
  }
  p {
    margin: 0;
  }
  .label {
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .top {
    display: flex;
    gap: 0.7rem;
    align-items: center;
  }
  .art {
    flex: none;
    width: 4.9rem;
  }
  .who {
    --name-size: 1.12rem;
    min-width: 0;
    color: var(--text-on-plate);
    font-size: 0.8rem;
  }
  .screen {
    display: grid;
    gap: 0.2rem;
    align-content: start;
    padding: 0.55rem 0.7rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    font-size: 0.82rem;
    line-height: 1.4;
  }
  .big strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.45rem;
    line-height: 1.1;
  }
  .big strong.bad {
    color: var(--warn);
  }
  .care {
    color: var(--warn);
  }
  .acts {
    display: flex;
    gap: 0.45rem;
  }
  .acts > :global(*) {
    flex: 1 1 auto;
    padding-inline: 0.5rem;
  }
</style>
