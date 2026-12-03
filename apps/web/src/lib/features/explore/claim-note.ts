import type { ExploreSystem } from '$lib/api/client';

/**
 * Find leaves out inhabited systems and systems being claimed. A system
 * whose station has not been reported for over 30 days is shown, because
 * the data cannot tell a finished colony from a lapsed claim: this is the
 * note it is shown with. Nothing for any other system.
 */
export function claimNoteWords(
  system:
    | Pick<ExploreSystem, 'claim_status' | 'claim_station_seen_at'>
    | null
    | undefined,
): string | null {
  if (system?.claim_status !== 'claim_ended_unknown') return null;
  const seen = system.claim_station_seen_at
    ? new Date(system.claim_station_seen_at)
    : null;
  const when =
    seen && !Number.isNaN(seen.getTime())
      ? seen.toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        })
      : null;
  return when
    ? `A station was last seen here on ${when}. Someone claimed this system and either finished or gave up. Check in game before you travel.`
    : 'A station was seen here more than 30 days ago. Someone claimed this system and either finished or gave up. Check in game before you travel.';
}
