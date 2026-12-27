// The day a commander flew last, by their own journals: how many jumps, how far,
// and what they sold. It is the flight log's own answer, asked for only while the
// front page is about a flight.
import { createQuery } from '@tanstack/svelte-query';
import {
  getFlightDay,
  getFlightDays,
  type JournalFlightDay,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { whileOpen } from '$lib/api/while-open';
import { timeZone } from '$lib/features/map/flight-log.svelte';

export function createFlownDay(
  asked: () => Readonly<{
    account: string;
    /** By their Frontier ID; none where the member has one commander. */
    whose: string | null;
  }> | null,
) {
  const account = $derived(asked()?.account ?? '');
  const days = createQuery(() => ({
    queryKey: queryKeys.flightDays(account),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getFlightDays(timeZone(), signal),
    enabled: asked() !== null,
    ...whileOpen({ flown: 300 }),
    retry: false,
  }));
  const one = $derived.by(() => {
    const each = asked() ? (days.data?.commanders ?? []) : [];
    const whose = asked()?.whose;
    return whose
      ? each.find((commander) => commander.journal_fid === whose)
      : each.length === 1
        ? each[0]
        : undefined;
  });
  const day = $derived(one?.days[0] ?? null);
  const answer = createQuery(() => {
    // Read here, not in `queryFn` (SellNow.svelte says why).
    const [id, zone] = [one?.commander_id ?? null, days.data?.time_zone ?? ''];
    const asked = day ?? '';
    return {
      queryKey: queryKeys.flightDay(account, id, asked, zone),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getFlightDay(asked, id, zone, signal),
      enabled: asked !== '',
      ...whileOpen({ flown: 60 }),
      retry: false,
    };
  });
  return {
    /** Null until it is known, or where there is none. */
    get day(): JournalFlightDay | null {
      return (day !== null && answer.data) || null;
    },
  };
}
