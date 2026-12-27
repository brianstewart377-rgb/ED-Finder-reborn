// What a fleet carrier's way to a build costs in tritium, and whether it has
// that. Frontier gives no sum. This is the players':
//
//   tonnes = 5 + light years × (25,000 + what is taken of its space + its tank) / 200,000
//
// rounded, for each jump. It was worked out on EDCD's Discord in June 2020 (by
// KAZAK0V and Gazelle, twice as much then; Frontier halved all of it that
// August) and is on CMDR Jixxed's page today (math.edomh.nl). Spansh's route
// planner gives the same tonnes for every one of the 62 jumps asked of it on 23
// December 2026 (./__fixtures__/spansh-carrier-jumps.json). It is said with
// "about" all the same: which systems it stops at is the member's choice, and
// tritium burnt on the way makes the next jump a little cheaper.
//
// A squadron's carrier is another ship with another mass, and none of Haul's.
import type { HaulCarrierPlace } from '$lib/api/client';
import { LANGUAGE } from '$lib/words/figures';
import { ago } from '$lib/words/ago';
import { CARRIER_JUMP_LY } from './carrier-where';
import { CARRIER_CAPACITY_T, lightYears, tonnes } from './haul';

/** What the tank holds: assumed full while nobody knows. */
const TANK_T = 1_000;

/** The tritium one jump takes. */
export const jumpFuel = (ly: number, usedT: number, tankT: number): number =>
  Math.round(5 + (ly * (CARRIER_CAPACITY_T + usedT + tankT)) / 200_000);

type Place = Pick<
  HaulCarrierPlace,
  'distance_ly' | 'fuel_t' | 'fuel_at' | 'tritium_t' | 'used_t' | 'tritium_near'
>;

export type CarrierFuel = Readonly<{
  /** "about 380 t of tritium", or null while nobody knows how full it is. */
  cost: string | null;
  /** "In the tank: 290 t, and 500 t in the hold." */
  has: string | null;
  /** Whether that is enough; null when either is not known. */
  enough: boolean | null;
  /** Who sells it nearest, where more is needed or may be. */
  seller: { station: string; system: string | null; away: string } | null;
  /** The rest, for whoever wants to know. */
  help: string;
}>;

const onDay = (iso: string): string =>
  new Intl.DateTimeFormat(LANGUAGE, { day: 'numeric', month: 'long' }).format(
    new Date(iso),
  );

/** How many jumps it is, in words. Null when it is there, or nobody knows. */
export function jumpsTo(ly: number | null | undefined): string | null {
  if (!ly) return null;
  const jumps = Math.ceil(ly / CARRIER_JUMP_LY);
  return `${jumps} ${jumps === 1 ? 'jump' : 'jumps'}`;
}

/** The fuel for the way to the system hauled to, with `loadT` more aboard than
 * now. Null when there is nothing to say: it is there already, nobody knows
 * where it is, or neither what it costs nor what it has. */
export function carrierFuel(
  carrier: Place,
  nowMs: number,
  loadT = 0,
): CarrierFuel | null {
  const { distance_ly: ly, fuel_t, fuel_at, tritium_t, used_t } = carrier;
  if (!ly) return null;
  const tank = fuel_t ?? null;
  const hold = tritium_t ?? 0;
  let needed: number | null = null;
  if (used_t !== null && used_t !== undefined) {
    const jumps = Math.ceil(ly / CARRIER_JUMP_LY);
    const taken = Math.min(CARRIER_CAPACITY_T, used_t + loadT);
    // Up to the next ten: too little is worse than a little over.
    needed =
      Math.ceil((jumps * jumpFuel(ly / jumps, taken, tank ?? TANK_T)) / 10) *
      10;
  }
  if (needed === null && tank === null) return null;
  const enough =
    needed === null || tank === null ? null : tank + hold >= needed;
  const near = carrier.tritium_near;
  return {
    cost: needed === null ? null : `about ${tonnes(needed)} of tritium`,
    has:
      tank !== null
        ? `In the tank: ${tonnes(tank)}${hold ? `, and ${tonnes(hold)} in the hold` : ''}.`
        : hold
          ? `In the hold: ${tonnes(hold)}.`
          : null,
    enough,
    seller:
      enough || !near
        ? null
        : {
            station: near.station_name,
            system: near.system_name ?? null,
            away: lightYears(near.distance_ly),
          },
    help: [
      needed === null
        ? 'Open Carrier Management in the game to see what the jumps cost: that depends on how full the carrier is.'
        : `Players’ sum, for jumps of up to ${CARRIER_JUMP_LY} ly${loadT ? ' with this load aboard' : ''}: 5 t a jump, and more the further it goes and the fuller it is.`,
      tank === null
        ? 'What is in the tank comes with the plugin, once you open Carrier Management.'
        : `The tank is as it was ${fuel_at ? ago(fuel_at, nowMs) : 'last'}: open Carrier Management after you fill it or it has jumped.`,
      ...(enough || !near
        ? []
        : [
            `The seller is the nearest to the carrier${near.largest_pad === 'L' ? ' with a large pad' : ', with no large pad known'}. It had ${tonnes(near.supply)} ${near.live ? ago(near.market_updated_at, nowMs) : `on ${onDay(near.market_updated_at)}`}. Carriers that sell it are not known here.`,
          ]),
    ].join(' '),
  };
}
