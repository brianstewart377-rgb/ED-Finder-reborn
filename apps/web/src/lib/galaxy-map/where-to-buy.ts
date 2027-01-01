/**
 * "Where to buy" on the galaxy map: the answer Haul already has, as the map
 * needs it. The stops of "Fewest stops" have their numbers, the other stations
 * are quieter, and the build's own system is there to measure by. Kept apart
 * from the map itself, as `./map-content.ts` is.
 *
 * Nothing is asked of the site for it: Haul hands its answer over
 * (`$lib/features/haul/kept-stations`), and the places came with that answer.
 */
import { figure } from '$lib/words/figures';
import { thisMinute } from '$lib/words/this-minute';
import type { HaulOffer, HaulSellersAnswer } from '$lib/api/client';
import type { Leg } from '$lib/features/haul/in-order';
import { ago, daysOld } from '$lib/words/ago';
import {
  asOf,
  fromArrival,
  isLongFlight,
  lightSeconds,
  lightYears,
  matchesText,
  padText,
  tonnes,
} from '$lib/features/haul/haul';
import {
  MOST_ICONS,
  type MapDrawing,
  type MapIcon,
  type MapSystem,
  type Rgb,
} from './map-content';
import { COLONIES_COLOUR } from './my-systems';
import {
  picture,
  placeAmong,
  systemsAmong,
  type Places,
} from './numbered-stops';

/** One good to buy at a station, and how much of it. */
export type ToBuy = Readonly<{
  name: string;
  tonnes: number;
  /** The station has less than is still to buy. */
  short: boolean;
}>;

export type StationToBuyAt = Readonly<{
  /** Its market's number. */
  market: number;
  name: string;
  id64: string;
  system: string;
  /** From where the search looked. */
  distanceLy: number;
  /** Of a stop: from the one before it, or of the first from where they are. */
  leg?: Leg | null;
  arrivalLs: number | null;
  pad: string | null;
  /** When a player last reported its market. */
  updatedAt: string;
  /** That was since the night's markets came in: it is said to the minute. */
  live?: boolean;
  old: boolean;
  /** Its number among the fewest stops; null for any other station. */
  stop: number | null;
  /** At a stop, what to buy there; elsewhere, what it has of what is wanted. */
  goods: readonly ToBuy[];
  /** Of how many goods it has all that is wanted; null for a station that is
   *  only there for the rest of a good the stops do not cover. */
  enoughOf: number | null;
}>;

export type WhereToBuy = Readonly<{
  /** When Haul was given the answer. */
  searchedAt: string;
  /** What is still to buy had changed by the time it was handed over. */
  changed: boolean;
  /** When the site last read the markets. */
  marketsAsOf: string | null;
  withinLy: number;
  /** The system of the build, or of the newest of the builds counted. */
  build: Readonly<{ id64: string; name: string }> | null;
  /** The system distances are told from. */
  from: Readonly<{ id64: string; name: string }> | null;
  /** How many goods are still to buy. */
  goods: number;
  /** What the stops do not cover. */
  left: readonly Readonly<{ name: string; tonnes: number }>[];
  /** The stops in their order, then the others as Haul lists them. */
  stations: readonly StationToBuyAt[];
  /** Where each system is, by its number. */
  places: Places;
  /** Where the goods go after the last stop, as the list in EDMC has it. Not known of a
   * search that was kept before that came along. */
  then?: readonly BringTo[];
  /** Who shops, by their Frontier ID: the order is from where they are. Not known of a
   * search that was kept before that came along. */
  shopper?: string | null;
}>;
/** The carrier that a load is for, or a building site: `market` is its number. */
export type BringTo = Readonly<{
  id64: string;
  /** The system's. */
  name: string;
  market: number | null;
  /** What the carrier or the site is called. */
  station: string | null;
}>;

const named = (good: { name?: string | null; symbol: string }): string =>
  good.name ?? good.symbol;

/** What the map needs of an answer, or null when there is nothing in it that
 *  can be shown: no station, or an answer kept from before places came with
 *  it. */
export function whereToBuyFrom(
  answer: HaulSellersAnswer,
  searchedAt: string,
  changed: boolean,
  legs: readonly (Leg | null)[] = [],
): WhereToBuy | null {
  const places = answer.places ?? {};
  const stations = new Map<number, StationToBuyAt>();
  const add = (
    station: HaulOffer,
    more: Pick<StationToBuyAt, 'stop' | 'goods' | 'enoughOf' | 'leg'>,
  ): void => {
    if (stations.has(station.market_id)) return;
    stations.set(station.market_id, {
      market: station.market_id,
      name: station.station_name,
      id64: station.system_id64,
      system: station.system_name ?? `System ${station.system_id64}`,
      distanceLy: station.distance_ly,
      arrivalLs: station.distance_to_arrival_ls ?? null,
      pad: station.largest_pad ?? null,
      updatedAt: station.market_updated_at,
      ...(station.live ? { live: true } : {}),
      old: station.old,
      ...more,
    });
  };
  const matches = new Map(
    (answer.stations ?? []).map((row) => [row.station.market_id, row.matches]),
  );
  answer.stops.forEach(({ station, goods }, at) =>
    add(station, {
      stop: at + 1,
      ...(legs[at] ? { leg: legs[at] } : {}),
      goods: goods.map((good) => ({
        name: named(good),
        tonnes: good.tonnes,
        short: good.short,
      })),
      enoughOf: matches.get(station.market_id) ?? null,
    }),
  );
  for (const row of answer.stations ?? [])
    add(row.station, {
      stop: null,
      goods: row.goods.map((good) => ({
        name: named(good),
        tonnes: good.tonnes,
        short: !good.enough,
      })),
      enoughOf: row.matches,
    });
  for (const one of answer.elsewhere ?? [])
    for (const { station, supply, enough } of one.sellers)
      add(station, {
        stop: null,
        goods: [
          {
            name: named(one),
            tonnes: Math.min(supply, one.tonnes),
            short: !enough,
          },
        ],
        enoughOf: null,
      });
  if (![...stations.values()].some(({ id64 }) => id64 in places)) return null;
  const build = answer.system_id64
    ? {
        id64: answer.system_id64,
        name: answer.system_name ?? `System ${answer.system_id64}`,
      }
    : null;
  return {
    searchedAt,
    changed,
    marketsAsOf: answer.markets_as_of ?? null,
    withinLy: answer.radius_ly,
    build,
    from: answer.near_id64
      ? {
          id64: answer.near_id64,
          name: answer.near_name ?? `System ${answer.near_id64}`,
        }
      : build,
    goods: answer.goods.length,
    left: answer.not_covered.map((good) => ({
      name: named(good),
      tonnes: good.tonnes,
    })),
    stations: [...stations.values()],
    places,
  };
}

// -- on the map -------------------------------------------------------------

export const STOPS_GROUP = 'Stops';
/** Lime: no star class has it, and no other layer. */
export const STOPS_COLOUR: Rgb = [204, 240, 64];
export const STATIONS_GROUP = 'Other stations';
/** The same, much quieter. */
export const STATIONS_COLOUR: Rgb = [132, 146, 88];
export const BUILD_GROUP = 'The build';

const stopPicture = (name: string): MapIcon =>
  picture(`stop-${name}`, STOPS_COLOUR);

/** The numbers over one system, the first stop at the top. All five in one
 *  system are one picture more than the map stacks. */
function numbersOver(stops: readonly number[]): MapIcon[] {
  return stops.length > MOST_ICONS
    ? [stopPicture('all')]
    : stops.toReversed().map((stop) => stopPicture(String(stop)));
}

/** A system of the answer, or null when nobody knows where it is. */
export const placeToBuyAt = (
  buying: WhereToBuy,
  system: { id64: string; name: string },
): MapSystem | null => placeAmong(buying.places, system);

/** The systems with a station in them, each once: the stops' first. */
const systemsWith = (
  buying: WhereToBuy,
  which: (station: StationToBuyAt) => boolean,
): MapSystem[] =>
  systemsAmong(
    buying.places,
    buying.stations
      .filter(which)
      .map(({ id64, system }) => ({ id64, name: system })),
  );

/** What is to be in one view: the stops (or, with none, every station) and
 *  the system they were looked for around. The build may be far from it. */
export function systemsToSee(buying: WhereToBuy): MapSystem[] {
  const stops = systemsWith(buying, (one) => one.stop !== null);
  const around = buying.from && placeToBuyAt(buying, buying.from);
  return [
    ...(stops.length ? stops : systemsWith(buying, () => true)),
    ...(around ? [around] : []),
  ];
}

export function whereToBuyDrawing(buying: WhereToBuy): MapDrawing {
  const build = buying.build && placeToBuyAt(buying, buying.build);
  return {
    groups: [
      { name: STOPS_GROUP, color: STOPS_COLOUR, markerStyle: 'disc' },
      ...(build
        ? [
            {
              name: BUILD_GROUP,
              color: COLONIES_COLOUR,
              markerStyle: 'disc' as const,
            },
          ]
        : []),
      { name: STATIONS_GROUP, color: STATIONS_COLOUR, markerStyle: 'disc' },
    ],
    systems: [
      ...systemsWith(buying, (one) => one.stop !== null).map((system) => ({
        system,
        groups: [STOPS_GROUP],
        icons: numbersOver(
          buying.stations.flatMap(({ id64, stop }) =>
            id64 === system.id64 && stop !== null ? [stop] : [],
          ),
        ),
      })),
      ...(build ? [{ system: build, groups: [BUILD_GROUP] }] : []),
      ...systemsWith(buying, (one) => one.stop === null).map((system) => ({
        system,
        groups: [STATIONS_GROUP],
      })),
    ],
  };
}

// -- in words ---------------------------------------------------------------

export const stopsOf = (buying: WhereToBuy): StationToBuyAt[] =>
  buying.stations.filter((one) => one.stop !== null);

export const othersOf = (buying: WhereToBuy): StationToBuyAt[] =>
  buying.stations.filter((one) => one.stop === null);

export const howMany = (count: number, one: string, more: string): string =>
  `${figure(count)} ${count === 1 ? one : more}`;

/** "Seen 12 minutes ago", "Market reported yesterday" or "Market 3 days old",
 *  always said: a market is only as good as its age. */
export function marketAge(
  station: Pick<StationToBuyAt, 'updatedAt' | 'old' | 'live'>,
  now = thisMinute(),
): string {
  if (station.live) return `Seen ${ago(station.updatedAt, now.valueOf())}`;
  const age = daysOld(station.updatedAt, now);
  return [
    age === 'today' || age === 'yesterday'
      ? `Market reported ${age}`
      : age && `Market ${age}`,
    station.old ? 'may be out of date' : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** "12.3 ly from stop 1 · 506 ls · large pad"; a station that is no stop, from
 *  where the search looked. */
export const whereItIs = (
  station: StationToBuyAt,
  { from }: Pick<WhereToBuy, 'from'>,
): string =>
  [
    station.leg
      ? `${lightYears(station.leg.ly)} from ${station.leg.from}`
      : `${lightYears(station.distanceLy)}${from ? ` from ${from.name}` : ''}`,
    station.arrivalLs === null
      ? fromArrival(null)
      : lightSeconds(station.arrivalLs),
    padText(station.pad),
  ].join(' · ');

/** "Steel 2,000 t", and "all it has" when that is less than is wanted. */
export const goodInWords = (good: ToBuy): string =>
  `${good.name} ${tonnes(good.tonnes)}${good.short ? ' (all it has)' : ''}`;

/** What another station is good for, in a few words. */
export const goodFor = (station: StationToBuyAt, buying: WhereToBuy): string =>
  station.enoughOf === null
    ? `For ${station.goods.map(goodInWords).join(', ')}`
    : `Enough of ${matchesText(station.enoughOf, buying.goods)} goods`;

/** The stops in one system, for its card. */
export const stopsAt = (buying: WhereToBuy, id64: string): StationToBuyAt[] =>
  stopsOf(buying).filter((one) => one.id64 === id64);

/** What a system's card says of buying there besides its stops: a line for the
 *  rest of its stations, and that the build is there. */
export function buyingOnCard(
  buying: WhereToBuy,
  id64: string,
  now = new Date(),
): string[] {
  const others = othersOf(buying).filter((one) => one.id64 === id64);
  return [
    ...(others.length === 1
      ? [
          `${others[0].name}: ${goodFor(others[0], buying)} · ${fromArrival(others[0].arrivalLs)}${isLongFlight(others[0].arrivalLs) ? ', a long flight in' : ''} · ${marketAge(others[0], now)}`,
        ]
      : others.length
        ? [`${others.length} other stations here sell some of what you need`]
        : []),
    ...(buying.build?.id64 === id64 ? ['What you are buying is for here'] : []),
  ];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Why the answer may no longer be right, or null while it is fresh. The site
 *  reads the markets again every night. */
export function outOfDate(buying: WhereToBuy, now = new Date()): string | null {
  if (buying.changed) return 'What you need has changed since this search.';
  return now.valueOf() - Date.parse(buying.searchedAt) > DAY_MS
    ? 'The markets have been read again since this search.'
    : null;
}

/** "Searched as of 14:02 today" reads badly: "You searched at 14:02 today". */
export const whenSearched = (stamp: string, now = new Date()): string =>
  asOf(stamp, now).replace(/^as of /u, '');
