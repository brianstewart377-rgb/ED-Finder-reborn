// How many times a fleet carrier must be filled to bring that much cargo: at
// the member's own carriers' room where Haul knows it, and otherwise at the
// most any carrier holds. The words always say which.
import { figure } from '$lib/words/figures';
import type { HaulAnswer } from '$lib/api/client';
import { tonnes } from '$lib/features/haul/haul';

/** What a fleet carrier holds with nothing else aboard, in tonnes. */
export const CARRIER_TONNES = 25_000;

export type Carriers = Pick<HaulAnswer, 'my_carriers'>;

/** The member's own carriers whose room is known. A name only where there are
 * two or more to tell apart. */
function rooms(
  haul: Carriers | null | undefined,
): { name: string | null; room: number }[] {
  const known = (haul?.my_carriers ?? []).flatMap((one) =>
    one.capacity_t && one.capacity_t > 0
      ? [{ name: one.commander_name || one.callsign, room: one.capacity_t }]
      : [],
  );
  return known.length === 1 ? [{ name: null, room: known[0].room }] : known;
}

const loads = (amount: number, room: number) => Math.ceil(amount / room);
const counted = (count: number) =>
  `${figure(count)} load${count === 1 ? '' : 's'}`;

/** "4 loads of your carrier (18,740 t)", for two "4 loads of Test Commander
 * One's carrier (18,740 t) or 3 loads of …", and with none known "3 loads of a
 * fleet carrier (25,000 t)". */
export function loadsPhrase(
  amount: number,
  haul: Carriers | null | undefined,
): string {
  const known = rooms(haul);
  if (!known.length)
    return `${counted(loads(amount, CARRIER_TONNES))} of a fleet carrier (${tonnes(CARRIER_TONNES)})`;
  return known
    .map(
      ({ name, room }) =>
        `${counted(loads(amount, room))} of ${name === null ? 'your' : `${name}'s`} carrier (${tonnes(room)})`,
    )
    .join(' or ');
}

/** The same count for a table's cell: "4", or "4 or 3". */
export function loadsShort(
  amount: number,
  haul: Carriers | null | undefined,
): string {
  const known = rooms(haul);
  const counts = (known.length ? known : [{ room: CARRIER_TONNES }]).map(
    ({ room }) => loads(amount, room),
  );
  return [...new Set(counts)].map((count) => figure(count)).join(' or ');
}

/** Where the figure for a load comes from. */
export function roomHelp(haul: Carriers | null | undefined): string {
  return rooms(haul).length
    ? 'Carrier loads are counted at what your own carrier can hold, as the game last gave it, with what is aboard now counted as room.'
    : `Haul does not know your carrier's room, so carrier loads are counted at a fleet carrier's whole ${tonnes(CARRIER_TONNES)}. One with services aboard holds less.`;
}
