// "Where I am" on the Map page: where each of the signed-in account's own
// commanders was last seen, as every other page has it (../last-seen).
import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
import {
  lastHeard,
  seenThere,
  whereNow,
  whyNoPlace,
} from '$lib/features/last-seen/last-seen';
import { chosenFromFind } from '$lib/galaxy-map/map-content';
import type { MyPlace } from '$lib/galaxy-map/my-place';

export function createMyPlace(shown: () => boolean) {
  const where = createLastSeen(shown);
  const each = $derived(
    where.each.map((seen) => ({
      seen,
      place: chosenFromFind({ ...seen.system, coords: seen.place }),
    })),
  );
  const chosen = $derived(where.chosen);
  const me = $derived(
    each.flatMap(({ seen, place }): MyPlace[] =>
      place
        ? [
            {
              commander: seen.commander,
              place,
              first: seen === chosen,
              // Said anew each time: the map is not drawn again for them.
              get heard() {
                return lastHeard(seen, where.now);
              },
              get there() {
                return seenThere(seen, where.now);
              },
            },
          ]
        : [],
    ),
  );

  return {
    /** There is an answer, or none is to be had just now. */
    get settled(): boolean {
      return shown() && where.settled;
    },
    /** To draw, or null while nobody knows. */
    get me(): readonly MyPlace[] | null {
      return shown() && me.length ? me : null;
    },
    /** Of each of theirs who cannot be drawn because no system of theirs is known:
     * whose place is missing, and what to do. One who neither plays nor is the one
     * the page goes by is left out. */
    get unknown(): readonly { what: string; todo: string }[] {
      if (!shown() || !where.settled || where.trouble) return [];
      return where.without
        .filter((one) => one === where.noPlace || one.plays?.now || one.told)
        .map((one) => whyNoPlace(one, where.now));
    },
    /** Why else there is nobody, or not everybody, to draw; null where there is. */
    get missing(): string | null {
      if (!shown() || !where.settled) return null;
      if (where.trouble && !each.length)
        return 'Could not be read just now. It is asked for again by itself.';
      return (
        each
          .filter(({ place }) => !place)
          .map(({ seen }) => {
            const [who, system, when] = whereNow(seen, where.now);
            return `${who} ${system}${when}. Our galaxy data does not have it, so it is not on the map.`;
          })
          .join(' ') || null
      );
    },
  };
}
