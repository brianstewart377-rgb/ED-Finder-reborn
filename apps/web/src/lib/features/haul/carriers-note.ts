// What Haul says of how much of the carriers' cargo it knows. With two
// commanders each has a carrier, seen at a time of its own: added up, the older
// total of one and the newer list of the other said that something was out of
// date when nothing was. So it is said of each, by name.
import type { HaulAnswer } from '$lib/api/client';
import { carrierName } from './carrier-where';
import { carrierNote } from './haul';

export function carriersNote(answer: HaulAnswer, now: Date): string | null {
  const mine = answer.my_carriers ?? [];
  if (mine.length < 2)
    return carrierNote(
      answer.carrier_total_t,
      answer.carrier_counted_t,
      answer.carrier_total_at,
      now,
      answer.carrier_at,
    );
  const each = mine.flatMap((one) => {
    const counted = answer.carriers?.find(
      ({ carrier_id }) => carrier_id === one.carrier_id,
    );
    return (
      carrierNote(
        one.total_t,
        counted?.counted_t,
        one.total_at,
        now,
        counted?.read_at,
        carrierName(one),
      ) ?? []
    );
  });
  return each.length > 0 ? each.join(' ') : null;
}
