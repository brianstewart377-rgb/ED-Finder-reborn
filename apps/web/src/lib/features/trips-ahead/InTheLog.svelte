<script lang="ts">
  // A planned trip in the flight log: that it is going, or once it has ended
  // what came of it, in one line.
  import { createQuery } from '@tanstack/svelte-query';
  import { getTrip, type JournalTrip } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { daysInWords } from '$lib/galaxy-map/trip';
  import { cameOfInWords, isGoing } from './flown';

  let {
    trip,
    whose,
    account,
    timeZone,
    onopen,
  }: {
    trip: JournalTrip;
    /** The commander's name, where there are two. */
    whose: string | null;
    account: string;
    /** The zone its days are counted in. */
    timeZone: string;
    onopen: () => void;
  } = $props();

  const going = $derived(isGoing(trip));
  const answer = createQuery(() => ({
    queryKey: queryKeys.trip(account, trip.trip_id, timeZone),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getTrip(trip.trip_id, timeZone, signal),
    enabled: !going,
    staleTime: 60_000,
    retry: 0,
  }));
  const came = $derived(answer.data && cameOfInWords(answer.data));
  const days = $derived(daysInWords(trip));
</script>

<p class="in-the-log" role="status" data-in-the-log={going ? 'going' : 'ended'}>
  {#if !going && came}<strong>{came}</strong>{/if}
  <span
    >{whose ? `${whose}: ` : ''}{going
      ? `in the flight log ${days.replace('Since', 'since')}.`
      : `flown ${days}.`}
    <button type="button" onclick={onopen}>Open it</button></span
  >
</p>

<style>
  .in-the-log {
    display: grid;
    gap: 0.15rem;
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  strong {
    font-family: var(--font-hud);
    font-size: 1.15rem;
    line-height: 1.25;
  }
  span {
    color: var(--text-muted);
  }
  span::first-letter {
    text-transform: uppercase;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
