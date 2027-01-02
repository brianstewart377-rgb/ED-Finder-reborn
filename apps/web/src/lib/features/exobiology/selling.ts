// Where to sell what a member carries, in words. The places come from the site
// (apps/api/src/edfinder_api/exobiology/to_sell.py); nothing is worked out again here.
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  ExobiologySellingPlaces,
  ExobiologySellingStation,
  ExobiologyWhereToSell,
  RouteStop,
} from '$lib/api/client';
import { runBy } from '$lib/features/claims/can-claim';
import { jumpLine } from '$lib/features/haul/carrier-where';
import { lightSeconds, lightYears, padText } from '$lib/features/haul/haul';
import { ago } from '$lib/words/ago';
import { figure } from '$lib/words/figures';
import { onDay } from './exobiology';
import { leg } from './good-order';
import { inFull, moreThanTheSum } from './my-samples';

/** So much is worth a word where the member looks for more: about what one
 * planet with Stratum Tectonicas pays without the first-time bonus. */
export const MUCH_AT_RISK = 19_000_000;

export type ToSell = Readonly<{
  what: string;
  /** Who buys it. */
  service: string;
  places: ExobiologySellingPlaces;
}>;

/** The member's own fleet carrier, where it buys what they carry. */
export type SellingCarrier = NonNullable<ExobiologySellingPlaces['carrier']>;

/** What a jump takes, one after the other (rules.json, minutes_per_jump). */
export const MINUTES_A_JUMP = 1.2;
/** Under this it is not worth a word how long the flight is. */
const LONG_ENOUGH_TO_SAY = 10;

/** "a few minutes", "about 25 minutes", "about an hour", "about 2.5 hours".
 * Never "about 0 minutes". */
export function aboutHowLong(minutes: number): string {
  if (minutes < 5) return 'a few minutes';
  if (minutes < 55) return `about ${Math.round(minutes / 5) * 5} minutes`;
  return minutes < 75
    ? 'about an hour'
    : `about ${figure(Math.round(minutes / 30) / 2)} hours`;
}

/** "3,118.5 ly, 48 jumps, about an hour". Of a ship whose range is not known
 * only the distance is said. */
export function wayInWords(ly: number, rangeLy: number | null): string {
  if (ly < 0.05) return 'where you are';
  if (rangeLy === null) return lightYears(ly);
  const { jumps } = leg({ x: 0, y: 0, z: 0 }, { x: ly, y: 0, z: 0 }, rangeLy);
  const minutes = jumps * MINUTES_A_JUMP;
  return [
    lightYears(ly),
    jumps === 1 ? '1 jump' : `${figure(jumps)} jumps`,
    ...(minutes >= LONG_ENOUGH_TO_SAY ? [aboutHowLong(minutes)] : []),
  ].join(', ');
}

/** "your carrier AAA-000" */
export const carrierName = ({ callsign }: SellingCarrier): string =>
  `your carrier ${callsign}`;

/** Whether their own carrier is as near as the nearest station, or nearer. */
export const carrierFirst = ({
  carrier,
  nearest,
}: ExobiologySellingPlaces): boolean =>
  Boolean(carrier) && (!nearest || carrier!.distance_ly <= nearest.distance_ly);

/** The jump it was asked to make: "Leaves for Sol in 9 min, at 21:40". */
export const carrierJump = (
  { jump }: SellingCarrier,
  nowMs: number,
): string | null =>
  jump
    ? jumpLine(
        {
          jump: {
            system_id64: jump.system.id64,
            system_name: jump.system.name,
            leaves_at: jump.leaves_at,
          },
        },
        nowMs,
      )
    : null;

const same = (
  one: ExobiologySellingStation | null | undefined,
  other: ExobiologySellingStation | null | undefined,
): boolean =>
  one?.name === other?.name && one?.system.id64 === other?.system.id64;

/** What the member has to sell, each with its places; one entry where one
 * station buys both. */
export function toSell(
  holding: ExobiologyHolding,
  where: ExobiologyWhereToSell,
): ToSell[] {
  const samples = holding.samples_total > 0;
  const scans = (holding.scans?.bodies ?? 0) > 0;
  if (
    samples &&
    scans &&
    where.samples.nearest &&
    same(where.samples.nearest, where.scans.nearest) &&
    same(where.samples.large_pad, where.scans.large_pad) &&
    same(where.samples.own, where.scans.own) &&
    where.samples.carrier?.carrier_id === where.scans.carrier?.carrier_id
  )
    return [
      {
        what: 'Samples and scans',
        service: 'Vista Genomics and Universal Cartographics',
        places: where.samples,
      },
    ];
  return [
    ...(samples
      ? [
          {
            what: 'Samples',
            service: 'Vista Genomics',
            places: where.samples,
          },
        ]
      : []),
    ...(scans
      ? [
          {
            what: 'Scans',
            service: 'Universal Cartographics',
            places: where.scans,
          },
        ]
      : []),
  ];
}

/** "3,118.5 ly, 48 jumps, about an hour · large pad · 5,037 ls from the star" */
export function stationFacts(
  station: ExobiologySellingStation,
  rangeLy: number | null = null,
): string {
  const { distance_ly, largest_pad, distance_to_arrival_ls: far } = station;
  return [
    wayInWords(distance_ly, rangeLy),
    padText(largest_pad),
    ...(typeof far === 'number' ? [`${lightSeconds(far)} from the star`] : []),
  ].join(' · ');
}

/** What is said in place of a station, where none was found. */
export function nothingKnown(where: ExobiologyWhereToSell): string {
  if (!where.last_seen.system)
    return 'ED-Finder does not know where you are, so it cannot say what is nearest.';
  return typeof where.looked_to_ly === 'number'
    ? `Nothing known within ${lightYears(where.looked_to_ly)}.`
    : 'ED-Finder has no list of stations to look in yet.';
}

/** Whose this is, by their Frontier ID: with all commanders together, the only
 *  one who carries any of it. Null when more than one does. */
export function carriedBy(
  { holdings }: ExobiologyMySamples,
  holding: ExobiologyHolding,
): string | null {
  const theirs = holding.journal_fid
    ? [holding]
    : holdings.filter((one) => one.journal_fid && one.total_cr > 0);
  return theirs.length === 1 ? (theirs[0].journal_fid ?? null) : null;
}

const HOUR = 3_600_000;
/** Where the distances are from. A place of the last hour is where they are. */
export function measuredFrom(
  where: ExobiologyWhereToSell,
  now: Date,
): string | null {
  const { system, seen_at } = where.last_seen;
  if (!system) return null;
  if (!seen_at) return `From ${system.name}.`;
  const hours = (now.valueOf() - Date.parse(seen_at)) / HOUR;
  const when =
    hours <= 1
      ? 'are now'
      : `were ${hours < 24 ? ago(seen_at, now.valueOf()) : `on ${onDay(seen_at)}`}`;
  return `From ${system.name}, where you ${when}.`;
}

/** The line above the targets: what is on board, and how far it is to sell
 * the greater part of it. Null while there is not much. */
export function atRiskLine(
  holding: ExobiologyHolding | null,
  where: ExobiologyWhereToSell | null,
  /** After "not sold", for a figure that is not today's (as-of.ts). */
  old: string | null = null,
  /** How far they jump, where that is known. */
  rangeLy: number | null = null,
): { sum: string; nearest: string | null } | null {
  if (!holding || holding.total_cr < MUCH_AT_RISK) return null;
  const { figure, unit } = inFull(holding.total_cr);
  const sum = `${moreThanTheSum(holding) ? 'At least ' : ''}${figure} ${unit} not sold${old ?? ' yet'}`;
  if (!where?.last_seen.system) return { sum, nearest: null };
  const mostly =
    holding.samples_cr * 2 >= holding.total_cr ? where.samples : where.scans;
  return { sum, nearest: nearestInWords(mostly, rangeLy) };
}

/** "Nearest place to sell: your carrier AAA-000, 14.4 ly, 1 jump." */
export function nearestInWords(
  places: ExobiologySellingPlaces,
  rangeLy: number | null,
): string | null {
  const mine = carrierFirst(places) ? places.carrier! : null;
  const one = mine ?? places.nearest;
  if (!one) return null;
  const name = mine ? carrierName(mine) : null;
  if (one.distance_ly < 0.05)
    return `You can sell it ${name ? `at ${name}, ` : ''}where you are.`;
  return `Nearest place to sell: ${name ? `${name}, ` : ''}${wayInWords(one.distance_ly, rangeLy)}.`;
}

/** Beside the member's own port: when it is worth the way. */
export const OWN_HELP =
  "Samples pay the same at every station. Scans you sell lift the influence of the faction that runs the station, samples do not. So players' guides say.";

/** The member's own port, where it is not the nearest one already named. */
export const ownElsewhere = (
  places: ExobiologySellingPlaces,
): ExobiologySellingStation | null =>
  places.own && !same(places.own, places.nearest) ? places.own : null;

/** The nearest of all is the member's own. */
export const nearestIsOwn = (places: ExobiologySellingPlaces): boolean =>
  Boolean(places.own) && same(places.own, places.nearest);

/** A place to sell as a stop in EDMC. "Sell samples and scans at ...". */
export const sellingStop = (
  station: Pick<ExobiologySellingStation, 'name' | 'system'>,
  what: string,
): RouteStop => ({
  system_id64: station.system.id64,
  system: station.system.name,
  words: `Sell ${what.toLowerCase()} at ${station.name}`,
});

/** The same for their own carrier: "Sell samples at your carrier AAA-000". */
export const carrierStop = (carrier: SellingCarrier, what: string): RouteStop =>
  sellingStop({ name: carrierName(carrier), system: carrier.system }, what);

/** Where a faction the member follows runs the station itself: what scans sold
 *  there do for it. Null elsewhere, also where only the system is theirs. */
export function runByYours(
  station: ExobiologySellingStation,
  followed: readonly string[],
  { scans, now }: { scans: boolean; now: number },
): string | null {
  const { yours, who } = runBy(station, now, followed);
  return yours
    ? `Run by your faction, ${who}${scans ? ': scans sold there lift its influence' : ''}.`
    : null;
}
