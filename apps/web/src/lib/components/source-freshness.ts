import type { SystemEconomies } from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';

export const AVAILABILITY_LABELS = {
  unknown: 'Unknown',
  unavailable: 'Temporarily unavailable',
} as const;

export type Availability = keyof typeof AVAILABILITY_LABELS;

/** Which of Find's fills Inspect's economies were read from: from the query
 *  Inspect already makes for them; never a new request. */
export type FactsSourceState = Readonly<{
  id64: Id64;
  status: 'loading' | 'available' | 'unknown' | 'unavailable';
  facts: SystemEconomies['context']['facts'] | null;
  retry: () => void;
}>;
