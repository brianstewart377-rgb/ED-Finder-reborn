// A year or a month of the member's own, from their journals. Offered to the app
// through ./client, like everything in this folder.
import { getJournalYear as getJournalYearCall } from './generated/sdk.gen';

export type {
  JournalYear,
  YearBuilt,
  YearLife,
  YearRoute,
  YearSystem,
} from './generated/types.gen';

/** "2026", or "2026-12" for a month of it; of one commander, or of all of them. */
export const getYear = async (
  period: string,
  commanderId: string | null,
  timeZone: string,
  signal?: AbortSignal,
) =>
  (
    await getJournalYearCall({
      path: { period },
      query: { commander_id: commanderId, time_zone: timeZone },
      throwOnError: true,
      signal,
    })
  ).data;
