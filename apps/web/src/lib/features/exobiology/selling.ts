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
import { lightSeconds, lightYears, padText } from '$lib/features/haul/haul';
import { onDay } from './exobiology';
import { credits } from './my-samples';

/** So much is worth a word where the member looks for more: about what one
 * planet with Stratum Tectonicas pays without the first-time bonus. */
export const MUCH_AT_RISK = 19_000_000;

export type ToSell = Readonly<{
  what: string;
  /** Who buys it. */
  service: string;
  places: ExobiologySellingPlaces;
}>;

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
    same(where.samples.own, where.scans.own)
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

/** "3,118.5 ly · large pad · 5,037 ls from the star" */
export function stationFacts(station: ExobiologySellingStation): string {
  const { distance_ly, largest_pad, distance_to_arrival_ls: far } = station;
  return [
    distance_ly < 0.05 ? 'where you are' : lightYears(distance_ly),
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

/** Where the distances are from. */
export function measuredFrom(where: ExobiologyWhereToSell): string | null {
  const { system, seen_at } = where.last_seen;
  return system
    ? `From ${system.name}${seen_at ? `, where you were on ${onDay(seen_at)}` : ''}.`
    : null;
}

/** The line above the targets: what is not sold, and how far it is to sell
 * the greater part of it. Null while there is not much. */
export function atRiskLine(
  holding: ExobiologyHolding | null,
  where: ExobiologyWhereToSell | null,
  /** After "on board", for a figure that is not today's (as-of.ts). */
  old: string | null = null,
): { sum: string; nearest: string | null } | null {
  if (!holding || holding.total_cr < MUCH_AT_RISK) return null;
  const sum = `${credits(holding.total_cr)} ${old === null ? 'not sold' : `on board${old}`}`;
  if (!where?.last_seen.system) return { sum, nearest: null };
  const mostly =
    holding.samples_cr * 2 >= holding.total_cr ? where.samples : where.scans;
  const { nearest } = mostly;
  return {
    sum,
    nearest: nearest
      ? nearest.distance_ly < 0.05
        ? 'You can sell it where you are.'
        : `Nearest place to sell: ${lightYears(nearest.distance_ly)}.`
      : null,
  };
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
  station: ExobiologySellingStation,
  what: string,
): RouteStop => ({
  system_id64: station.system.id64,
  system: station.system.name,
  words: `Sell ${what.toLowerCase()} at ${station.name}`,
});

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
