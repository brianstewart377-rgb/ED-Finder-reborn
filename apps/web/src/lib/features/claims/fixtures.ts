// What the site answers about real systems, for the tests of the pages that
// ask: tests/test_can_claim.py writes the file and checks it.
import type { ClaimPlaces, SystemClaimState } from '$lib/api/client';
import { parseId64, type Id64 } from '$lib/domain/id64';
import answer from './__fixtures__/can-claim.json';
import places from './__fixtures__/claim-places.json';

/** In reach; in reach, with Guardian signals; far; inhabited; very far. */
export const CLAIM_STATES = answer.systems.map(
  (one) =>
    ({
      ...one,
      system_id64: parseId64(one.system_id64),
      reach_ly: answer.reach_ly,
    }) as SystemClaimState,
);

/** The site's answer to one question: the systems it has, in the order asked. */
export const claimAnswer = async (
  systems: readonly Id64[],
): Promise<readonly SystemClaimState[]> =>
  systems.flatMap(
    (id) => CLAIM_STATES.find((one) => one.system_id64 === id) ?? [],
  );

/** The stations that sell a claim on the first of them, and who runs each
 *  (tests/test_whose_colony.py). */
export const CLAIM_PLACES: ClaimPlaces = places;
