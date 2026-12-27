// "Where I am" on the Map page: where each of the signed-in account's own
// commanders was last seen, as every other page has it (../last-seen).
import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
import {
  lastHeard,
  seenThere,
  whereNow,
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
    /** Why there is nobody, or not everybody, to draw; null where there is. */
    get missing(): string | null {
      if (!shown() || !where.settled) return null;
      if (!each.length)
        return where.trouble
          ? 'Could not be read just now. It is asked for again by itself.'
          : 'Not known yet. Tick "Tell ED-Finder which system I\'m in" in EDMC\'s Settings, on the ED-Finder tab, or upload your journals on the Account page.';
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
