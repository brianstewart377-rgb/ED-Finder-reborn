// Where one of the member's commanders went in some days, and what they left there, for
// the map's Exploring view. Offered to the app through ./client, like everything here.
import { getJournalOnMap as getJournalOnMapCall } from './generated/sdk.gen';

export type { JournalOnMap, OnMapFound } from './generated/types.gen';

/** `span`: "30-days", a year, or the number of a trip; of a commander by the Frontier
 * ID, or with none of the member's first. */
export const getJournalOnMap = async (
  span: string,
  commander: string | null,
  timeZone: string,
  signal?: AbortSignal,
) =>
  (
    await getJournalOnMapCall({
      query: { span, commander, time_zone: timeZone },
      throwOnError: true,
      signal,
    })
  ).data;
