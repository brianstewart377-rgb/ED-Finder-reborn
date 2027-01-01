/**
 * The Map's Hauling view: what to do next with their carriers. The stops to buy at in
 * their order and the way between them, each carrier with its room and where it jumps
 * next, and the builds that wait for goods; the key beside the map, the list "Buy in
 * this order", and what a system's card says of it.
 *
 * The stops are Haul's: of the search it handed over (../haul/kept-stations.ts), or of
 * the list that was sent to EDMC (../route). Their order is the one they came in. The map
 * never looks for stations itself. Which builds count, how full one is, and how much room
 * a carrier has is worked out as on Haul's page (../haul). What asks the site is
 * ./my-hauling.svelte.ts.
 */
import type {
  HaulAnswer,
  HaulBuild,
  HaulCarrierPlace,
  HaulCarriersAnswer,
  MyRoute,
} from '$lib/api/client';
import { sitesToBringTo, stillNeeded } from '$lib/features/haul/bring-to';
import { carrierRoom } from '$lib/features/haul/carrier-fit';
import { jumpFuel, jumpsTo } from '$lib/features/haul/carrier-fuel';
import {
  atTime,
  CARRIER_JUMP_LY,
  carrierName,
  carrierSystem,
  jumpLine,
  seenWhen,
} from '$lib/features/haul/carrier-where';
import {
  buildNames,
  fromArrival,
  lightSeconds,
  lightYears,
  percentDone,
  shareDelivered,
  tableFor,
  tonnes,
} from '$lib/features/haul/haul';
import { carrierIsOld } from '$lib/features/haul/loads';
import { isPlanned } from '$lib/features/haul/planned';
import { isBringTo, isCarrier } from '$lib/features/route/my-route.svelte';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';
import { aimAtAll, fitting } from '$lib/galaxy-map/flight-log';
import type { MapAim } from '$lib/galaxy-map/GalaxyMap.svelte';
import {
  starGroup,
  starGroups,
  type MapDrawing,
  type MapSystem,
} from '$lib/galaxy-map/map-content';
import type {
  Line,
  Mark,
  Marks,
  Path,
  Pointer,
} from '$lib/galaxy-map/marks/draw';
import {
  marketAge,
  stopsOf,
  type BringTo,
  type StationToBuyAt,
  type WhereToBuy,
} from '$lib/galaxy-map/where-to-buy';
import { apart, type Place } from '$lib/spatial/apart';
import { counted, figure } from '$lib/words/figures';
import type { CardLine } from './card-lines';
import type { KeyRow, Listed } from './exobiology-view';

/** The camera's key: another list is another look. */
export const haulingAim = (list: string | null): string =>
  `view hauling ${list ?? ''}`.trim();
/** What is no further than this from the stops belongs in the first look; what is further
 * off stands on a board at the edge of the picture. */
const NEAR_LY = 250;
/** So many goods of a stop are on its line; all of them are on its card. */
const NAMED_GOODS = 2;
/** What a card says of a build that has no site yet. */
const PLANNED = 'Planned, an estimate';
/** The way is neither new nor old: it is still to be flown. */
const WAY_AGE = 0.45;

export const HAULING_ROWS = ['stop', 'round', 'carrier', 'waiting'] as const;
export type HaulingRowId = (typeof HAULING_ROWS)[number];

/** A station to buy at. */
export type Stop = Readonly<{
  /** Its place in the list, as Haul and EDMC have it. */
  number: number;
  market: number | null;
  name: string;
  id64: string;
  system: string;
  arrivalLs: number | null;
  goods: readonly Readonly<{ name: string; tonnes: number }>[];
  /** What the search in this tab has of its market. */
  seen: StationToBuyAt | null;
}>;
export type ShoppingList = Readonly<{
  /** Which one it is, for the camera: the same shopping is the same look. */
  id: string;
  /** The list in EDMC that it is; null of a search. */
  route: string | null;
  from: 'haul' | 'edmc';
  /** When it was searched for, or sent. */
  at: string;
  /** The ones still ahead. */
  stops: readonly Stop[];
  /** How many are behind them. */
  done: number;
  /** Where the goods go after the last of them, as Haul and EDMC have it. */
  then: readonly BringTo[];
  /** Who shops, by their Frontier ID, as Haul or the list in EDMC has it; null where
   * neither says: then it is whoever the page goes by. */
  shopper: string | null;
  /** The search in this tab is of just this shopping. */
  searched: boolean;
}>;

const sumOf = (goods: readonly { tonnes: number }[]): number =>
  goods.reduce((sum, one) => sum + one.tonnes, 0);

const shopsOf = (list: MyRoute) => list.stops.filter((one) => !isBringTo(one));

/** A list in EDMC without the building sites that are known to need nothing more of it,
 * as Haul shows it. A site that Haul does not have stays. */
function withoutFull(list: MyRoute, haul: HaulAnswer | null): MyRoute {
  if (!haul) return list;
  const builds = [...haul.builds, ...(haul.shared ?? [])];
  const known = new Set(
    [...builds, ...(haul.finished ?? [])].map(({ market_id }) => market_id),
  );
  const needing = sitesToBringTo(builds, {
    stops: shopsOf(list).map(({ goods }) => ({ goods: goods ?? [] })),
  });
  return stillNeeded(list, [
    ...needing,
    ...list.stops.filter(({ market_id }) => !known.has(market_id ?? 0)),
  ]);
}

/** The list the view goes by: the one this commander sent to EDMC, with its stops, its
 * order and its end, as that is what the plugin takes them along; or Haul's search that
 * this tab holds, where that is newer. `asked`: the page was opened on the search. Then
 * it is that shopping, and a list of a part of it, or of something else, does not take
 * its place. A search is of the one it was made for, who need not be the one the page
 * goes by: it is their list that it is held against. What the other commander buys is
 * shown where the one the page goes by has nothing in EDMC. */
export function shoppingList({
  buying,
  asked,
  routes,
  whose,
  haul = null,
}: Readonly<{
  buying: WhereToBuy | null;
  asked: boolean;
  /** What the builds still need, once it is read. */
  haul?: HaulAnswer | null;
  routes: readonly MyRoute[];
  /** The commander the page goes by, by their Frontier ID. */
  whose: string | null;
}>): ShoppingList | null {
  const lists = routes.filter(
    (one) => one.kind === 'buying' && shopsOf(one).length > 0,
  );
  const listOf = (fid: string | null): MyRoute | null =>
    lists.find((one) => one.commander === fid) ??
    lists.find((one) => !one.commander) ??
    // Nobody can say who it is: then any list may be theirs.
    (fid === null ? (lists[0] ?? null) : null);
  const stops = buying ? stopsOf(buying) : [];
  const shopper = (stops.length ? buying?.shopper : null) ?? whose;
  /** The search is the other commander's, the page was not opened on it, and the one it
   * goes by has shopping of their own. */
  const pagesOwn =
    asked || shopper === whose
      ? null
      : (lists.find(
          (one) => one.commander === whose && one.done < one.stops.length,
        ) ?? null);
  const own = pagesOwn ?? listOf(shopper);
  const isLater = (one: MyRoute): boolean =>
    buying !== null && Date.parse(one.sent_at) > Date.parse(buying.searchedAt);
  const inSearch = (one: MyRoute): boolean =>
    shopsOf(one).every(({ market_id }) =>
      stops.some(({ market }) => market === market_id),
    );
  /** All of it: where two share the stops out, each has less. */
  const isWhole = (one: MyRoute): boolean =>
    shopsOf(one).length === stops.length &&
    stops.every(({ market, goods }) =>
      shopsOf(one).some(
        (shop) =>
          shop.market_id === market && sumOf(shop.goods ?? []) === sumOf(goods),
      ),
    );

  if (
    buying &&
    stops.length &&
    !pagesOwn &&
    (!own || !isLater(own) || (asked && !isWhole(own)))
  ) {
    const since = lists.filter((one) => isLater(one) && inSearch(one));
    /** Everyone who was to buy there has been. */
    const isDone = (market: number): boolean => {
      const at = since.flatMap((one) =>
        one.stops.flatMap(({ market_id }, n) =>
          market_id === market ? [n < one.done] : [],
        ),
      );
      return at.length > 0 && at.every(Boolean);
    };
    const ahead = stops.filter(({ market }) => !isDone(market));
    return {
      id: buying.searchedAt,
      route: null,
      from: 'haul',
      at: buying.searchedAt,
      stops: ahead.map((one) => ({
        number: one.stop!,
        market: one.market,
        name: one.name,
        id64: one.id64,
        system: one.system,
        arrivalLs: one.arrivalLs,
        goods: one.goods,
        seen: one,
      })),
      done: stops.length - ahead.length,
      then: buying.then ?? [],
      shopper: buying.shopper ?? null,
      searched: true,
    };
  }
  const newest = own ?? lists[0];
  if (!newest) return null;
  const sent = withoutFull(newest, haul);
  const shops = shopsOf(sent);
  const searched = isLater(sent) && isWhole(sent);
  return {
    id: searched ? buying!.searchedAt : sent.route_id,
    route: sent.route_id,
    from: 'edmc',
    at: sent.sent_at,
    stops: sent.stops.flatMap((one, n): Stop[] =>
      n < sent.done || isBringTo(one)
        ? []
        : [
            {
              number: shops.indexOf(one) + 1,
              market: one.market_id ?? null,
              name: one.station ?? one.system,
              id64: one.system_id64,
              system: one.system,
              arrivalLs: one.arrival_ls ?? null,
              goods: one.goods ?? [],
              seen:
                buying?.stations.find(
                  ({ market }) => market === one.market_id,
                ) ?? null,
            },
          ],
    ),
    done: sent.stops.slice(0, sent.done).filter((one) => !isBringTo(one))
      .length,
    then: sent.stops
      .slice(sent.done)
      .filter(isBringTo)
      .map(({ system_id64, system, market_id, station }) => ({
        id64: system_id64,
        name: system,
        market: market_id ?? null,
        station: station ?? null,
      })),
    shopper: sent.commander ?? null,
    searched,
  };
}

/** Of the builds that count in Haul (../haul/counted.ts), those that still need something. */
export const waitingBuilds = (counted: readonly HaulBuild[]): HaulBuild[] =>
  counted.filter(({ needs }) => needs.left_t > 0);

export type HaulingGiven = Readonly<{
  me: MapSystem | null;
  here: string;
  /** Who shops, where that is not the one the page goes by, and where they are. */
  shopper: Readonly<{ name: string; at: MapSystem | null }> | null;
  list: ShoppingList | null;
  /** Null until it is read, or where it could not be. */
  haul: HaulAnswer | null;
  /** Those that count and wait for goods; null while it is not known which count. */
  builds: readonly HaulBuild[] | null;
  carriers: HaulCarriersAnswer | null;
  /** Where the systems are, by their numbers. */
  places: Readonly<Record<string, Place>>;
  now: number;
  /** All that the first look goes by is there, or is not to be had. */
  settled: boolean;
  off: ReadonlySet<HaulingRowId>;
  /** More around what is looked at, for a map taller than wide. */
  phone: boolean;
}>;
export type HaulingView = Readonly<{
  /** Still to buy at the stops ahead; null with no list. */
  toBuy: string | null;
  /** The jump that is asked for and comes first: "ABC-022", and when. */
  leaves: Readonly<{ callsign: string; at: string }> | null;
  /** "251.3 ly", from where they are to where the goods go; null where any of it is not
   * known. */
  way: string | null;
  rows: readonly KeyRow<HaulingRowId>[];
  next: readonly (Listed & { key: string })[];
  /** Where the goods go after the last of them; empty where that is not known. */
  then: readonly (Listed & { key: string })[];
  all: readonly Readonly<{
    id: HaulingRowId;
    name: string;
    systems: Listed[];
  }>[];
  marks: Marks;
  drawing: MapDrawing;
  aim: MapAim | null;
  lines: ReadonlyMap<string, readonly CardLine[]>;
  todo: ReadonlyMap<string, string>;
}>;

const at = ({ x, y, z }: Place) => [x, y, z] as const;
const leaves = (...parts: (string | false | null)[]): string | null =>
  parts.filter(Boolean).join(' ') || null;
/** Of a kind, what nobody can put on the map, by name. */
function unplaced(names: readonly string[]): string | null {
  const one = names.length === 1;
  return names.length
    ? `Not on the map, as ED-Finder does not know where ${one ? 'it is' : 'they are'}: ${names.join(', ')}.`
    : null;
}

export function haulingView(given: HaulingGiven): HaulingView {
  const { me, shopper, list, haul, off, now } = given;
  const waits = given.builds ?? [];
  const placed = (
    id64: string | null | undefined,
    name: string,
  ): MapSystem | null => {
    const place = id64 ? given.places[id64] : undefined;
    return place && id64
      ? { id64, name, x: place.x, y: place.y, z: place.z, star: null }
      : null;
  };

  // -- what there is -----------------------------------------------------------
  const stops = (list?.stops ?? []).map((stop) => ({
    stop,
    system: placed(stop.id64, stop.system),
    tonnes: sumOf(stop.goods),
  }));
  const onMap = stops.flatMap((one) =>
    one.system ? [{ ...one, system: one.system }] : [],
  );
  /** One house for a system, with all that is being built in it. */
  const sites = [
    ...new Set(waits.map((one) => one.system_id64 ?? buildNames(one).system)),
  ].map((of) => {
    const builds = waits.filter(
      (one) => (one.system_id64 ?? buildNames(one).system) === of,
    );
    const { system } = buildNames(builds[0]);
    const done =
      builds.length === 1 ? null : shareDelivered(tableFor(builds, null));
    return {
      id64: builds[0].system_id64 ?? null,
      name: system,
      system: placed(builds[0].system_id64, system),
      builds,
      left: builds.reduce((sum, { needs }) => sum + needs.left_t, 0),
      share:
        done === null
          ? builds.reduce((sum, { progress }) => sum + progress, 0) /
            builds.length
          : done / 100,
    };
  });
  const fleet = (given.carriers?.carriers ?? []).map((one) => {
    const held = haul?.carriers?.find(
      ({ carrier_id }) => carrier_id === one.carrier_id,
    );
    const jump = one.jump ?? null;
    const name = jump && (jump.system_name ?? `System ${jump.system_id64}`);
    return {
      one,
      room: held ? carrierRoom(held) : null,
      old: carrierIsOld(held?.read_at, now),
      system: one.place
        ? ({
            id64: one.system_id64!,
            name: carrierSystem(one)!,
            ...one.place,
            star: null,
          } satisfies MapSystem)
        : null,
      jump,
      to:
        jump && name
          ? jump.place
            ? ({
                id64: jump.system_id64,
                name,
                ...jump.place,
                star: null,
              } satisfies MapSystem)
            : placed(jump.system_id64, name)
          : null,
      /** Its time is over, and no line has said where it is since. */
      late: jump !== null && Date.parse(jump.leaves_at) <= now,
    };
  });
  const roomOf = ({ room, old }: (typeof fleet)[number]): string =>
    room === null
      ? 'room not known'
      : `${tonnes(room)} free${old ? ', seen over 2 days ago' : ''}`;
  const standing = (id64: string): string[] =>
    fleet
      .filter(({ system }) => system?.id64 === id64)
      .map(({ one }) => one.callsign);

  // -- the way -----------------------------------------------------------------
  /** Where the one who shops is, as in Haul: the order of the stops goes by that. */
  const start = shopper ? shopper.at : me;
  const last =
    onMap.at(-1)?.system ?? (list?.done && !stops.length ? start : null);
  /** After the last stop: where Haul and EDMC have it that the goods go; null where
   * nobody can place it. A carrier may have jumped since. One that is about to jump
   * counts as where it goes, as in Haul. */
  const ends = (list?.then ?? []).map(({ id64, name, market }) => {
    const ship = fleet.find(({ one }) => Number(one.carrier_id) === market);
    return ship?.jump ? ship.to : (ship?.system ?? placed(id64, name));
  });
  const end = ends.filter((one) => one !== null);
  const way = last
    ? [
        ...(start ? [start] : []),
        ...onMap.map(({ system }) => system),
        ...end,
      ].filter((one, n, all) => n === 0 || one.id64 !== all[n - 1].id64)
    : [];
  /** What the way leaves out: then it has no light years, as they would be too few. */
  const leftOut = [
    onMap.length < stops.length &&
      'It leaves out the stops that are not on the map.',
    ends.length === 0 &&
      'It ends at the last stop: where the goods go is not known.',
    end.length < ends.length &&
      'It leaves out where the goods go, as that is not on the map.',
  ].filter((one) => one !== false);
  // Each to the tenth, as Haul adds them up (../haul/in-order.ts).
  const far = lightYears(
    way.reduce(
      (sum, one, n) =>
        sum + (n ? Math.round(apart(one, way[n - 1]) * 10) / 10 : 0),
      0,
    ),
  );
  const path: Path | null =
    way.length > 1 && !off.has('round')
      ? {
          points: way.map((one, n) => ({
            at: at(one),
            age: WAY_AGE,
            joined: n > 0,
          })),
          from: null,
          arrows: true,
        }
      : null;
  const jumps = off.has('carrier')
    ? []
    : fleet.flatMap(({ system, to }): Line[] =>
        system && to && system.id64 !== to.id64
          ? [
              {
                from: at(system),
                to: at(to),
                tone: '--mark-carrier',
                words: '',
                quiet: true,
              },
            ]
          : [],
      );

  // -- the signs ---------------------------------------------------------------
  const inARow = (...parts: (string | false | null | undefined)[]) =>
    parts.filter(Boolean).join(' · ');
  const marks: Mark[] = [
    ...(me
      ? [
          {
            id64: me.id64,
            at: at(me),
            sign: 'me' as const,
            name: me.name,
            more: given.here,
            rank: 0,
            named: true,
          },
        ]
      : []),
    ...(shopper?.at && way.length > 1 && shopper.at.id64 !== me?.id64
      ? [
          {
            id64: shopper.at.id64,
            at: at(shopper.at),
            sign: 'me' as const,
            name: shopper.at.name,
            more: `${shopper.name} was last seen here`,
            rank: 0.5,
            named: true,
          },
        ]
      : []),
    ...(off.has('stop') ? [] : onMap).map(({ stop, system }, n): Mark => {
      // Two stations of one system are two signs and one name.
      const here = onMap.filter((one) => one.system.id64 === system.id64);
      return {
        id64: system.id64,
        at: at(system),
        sign: 'stop',
        number: stop.number,
        name: system.name,
        more: inARow(
          here.length > 1 ? counted(here.length, 'stop') : stop.name,
          tonnes(here.reduce((sum, one) => sum + one.tonnes, 0)),
          !off.has('carrier') && standing(system.id64).join(' and '),
        ),
        rank: 1 + n / 1000,
        named: true,
      };
    }),
    ...(off.has('waiting') ? [] : sites).flatMap((one, n): Mark[] =>
      one.system
        ? [
            {
              id64: one.system.id64,
              at: at(one.system),
              sign: 'building',
              share: one.share,
              name: one.name,
              more: inARow(
                `${tonnes(one.left)} to bring`,
                !off.has('carrier') && standing(one.system.id64).join(' and '),
              ),
              rank: 1.9 + n / 1000,
              named: true,
            },
          ]
        : [],
    ),
    ...(off.has('carrier') ? [] : fleet).flatMap((ship, n): Mark[] => {
      const { one, system, to, late } = ship;
      return [
        ...(system
          ? [
              {
                id64: system.id64,
                at: at(system),
                sign: 'carrier' as const,
                name: one.callsign,
                more: roomOf(ship),
                rank: 2 + n / 1000,
                named: true,
              },
            ]
          : []),
        ...(to
          ? [
              {
                id64: to.id64,
                at: at(to),
                sign: 'carrier-next' as const,
                name: one.callsign,
                more: late
                  ? `was to jump here at ${atTime(one.jump!.leaves_at, now)}`
                  : `is here after ${atTime(one.jump!.leaves_at, now)}`,
                rank: 2.5 + n / 1000,
                named: true,
              },
            ]
          : []),
      ];
    }),
  ];
  const middle = onMap[0]?.system ?? me;
  const pointers: Pointer[] = [
    ...(off.has('waiting') ? [] : sites).flatMap(
      ({ system, name }): Pointer[] => {
        const jump = system && middle && jumpsTo(apart(system, middle));
        return system
          ? [
              {
                at: at(system),
                sign: 'building',
                words: inARow(
                  name,
                  jump && jump.replace(' ', ' carrier '),
                  !off.has('carrier') && standing(system.id64).join(' and '),
                ),
              },
            ]
          : [];
      },
    ),
    ...(off.has('carrier') ? [] : fleet).flatMap(
      ({ one, system, late }): Pointer[] =>
        // One that stands at a build has the build's board.
        system &&
        (off.has('waiting') ||
          !sites.some((site) => site.system?.id64 === system.id64))
          ? [
              {
                at: at(system),
                sign: 'carrier',
                words: inARow(
                  one.callsign,
                  middle && lightYears(apart(system, middle)),
                  one.jump &&
                    !late &&
                    `leaves at ${atTime(one.jump.leaves_at, now)}`,
                ),
              },
            ]
          : [],
    ),
  ];

  // -- buy in this order -------------------------------------------------------
  const goodsIn = (
    goods: readonly { name: string; tonnes: number }[],
    most = Infinity,
  ): string => {
    const first = goods
      .toSorted((a, b) => b.tonnes - a.tonnes)
      .slice(0, most)
      .map((one) => `${one.name} ${tonnes(one.tonnes)}`);
    return [
      ...first,
      ...(goods.length > first.length
        ? [`${figure(goods.length - first.length)} more`]
        : []),
    ].join(', ');
  };
  const next = stops.map(({ stop, system, tonnes: all }) => ({
    key: `${stop.number} ${stop.id64}`,
    id64: stop.id64,
    name: stop.name,
    sign: 'stop' as const,
    number: stop.number,
    words: inARow(
      stop.system,
      stop.arrivalLs !== null && lightSeconds(stop.arrivalLs),
      !system && 'not on the map',
    ),
    more: goodsIn(stop.goods, NAMED_GOODS),
    pay: tonnes(all),
    copy: stop.system,
  }));

  const then = (list?.then ?? []).map(({ id64, name, market, station }) => {
    const ship = fleet.find(({ one }) => Number(one.carrier_id) === market);
    const jump = ship?.jump ?? null;
    const system = jump
      ? (jump.system_name ?? `System ${jump.system_id64}`)
      : (ship?.system?.name ?? name);
    const isShip =
      !!ship ||
      isCarrier({ system_id64: id64, system: name, station: station ?? '' });
    return {
      key: `then ${market} ${id64}`,
      id64: jump?.system_id64 ?? ship?.system?.id64 ?? id64,
      name: `Then to ${ship?.one.callsign ?? station ?? name}`,
      sign: isShip
        ? jump
          ? ('carrier-next' as const)
          : ('carrier' as const)
        : ('building' as const),
      share: waits.find(({ market_id }) => market_id === market)?.progress,
      words: !jump
        ? `in ${system}`
        : ship!.late
          ? `was to jump to ${system} at ${atTime(jump.leaves_at, now)}, not seen since`
          : `in ${system} after ${atTime(jump.leaves_at, now)}`,
      more: '',
      pay: '',
      copy: system,
    };
  });

  // -- the cards ---------------------------------------------------------------
  const cards = new Map<string, CardLine[]>();
  const todo = new Map<string, string>();
  const put = (id64: string, line: CardLine) =>
    cards.set(id64, [...(cards.get(id64) ?? []), line]);
  for (const { stop } of stops) {
    todo.set(
      stop.id64,
      wordsForAStop(
        [todo.get(stop.id64), `Buy at ${stop.name}: ${goodsIn(stop.goods)}`]
          .filter(Boolean)
          .join('\n'),
      ),
    );
    // Haul's own search has its stops on the card already, with their markets.
    if (list?.from === 'edmc')
      put(stop.id64, {
        sign: 'stop',
        number: stop.number,
        title: stop.name,
        planet: null,
        says: [
          fromArrival(stop.arrivalLs),
          ...(stop.seen ? [marketAge(stop.seen, new Date(now))] : []),
          goodsIn(stop.goods),
        ],
        pay: tonnes(sumOf(stop.goods)),
      });
  }
  for (const { id64, builds } of sites)
    for (const one of id64 ? builds : [])
      put(id64!, {
        sign: 'building',
        share: one.progress,
        title: buildNames(one).site,
        planet: null,
        says: [
          ...(isPlanned(one) ? [PLANNED] : []),
          `${tonnes(one.needs.left_t)} to bring`,
          ...(one.needs.to_buy_t < one.needs.left_t
            ? [`${tonnes(one.needs.to_buy_t)} of it still to buy`]
            : []),
        ],
        pay: `${percentDone(one.progress)}%`,
      });
  for (const ship of fleet) {
    const { one, system, to } = ship;
    const tank = tankWords(one);
    if (system)
      put(system.id64, {
        sign: 'carrier',
        title: carrierName(one),
        planet: null,
        says: [
          roomOf(ship),
          ...(tank ? [tank] : []),
          ...[jumpLine(one, now), seenWhen(one, now)].filter(
            (line) => line !== null,
          ),
        ],
      });
    if (to && to.id64 !== system?.id64)
      put(to.id64, {
        sign: 'carrier-next',
        title: carrierName(one),
        planet: null,
        says: [jumpLine(one, now) ?? ''].filter(Boolean),
      });
  }

  // -- the first look ----------------------------------------------------------
  const others = [
    ...(me ? [me] : []),
    ...(start && way.length > 1 ? [start] : []),
    ...end,
    ...fleet.flatMap(({ system, to }) => [system, to]),
    ...sites.map(({ system }) => system),
  ].filter((one) => one !== null);
  const core = onMap.length
    ? onMap.map(({ system }) => system)
    : others.slice(0, 1);
  const look = [
    ...core,
    ...others.filter((one) => core.some((stop) => apart(stop, one) <= NEAR_LY)),
  ];

  const systems = [
    ...new Map(
      [...onMap.map(({ system }) => system), ...others].map(
        (one) => [one.id64, one] as const,
      ),
    ).values(),
  ];

  // -- the key -----------------------------------------------------------------
  const soonest = fleet
    .filter(({ jump, late }) => jump && !late)
    .toSorted(
      (a, b) => Date.parse(a.jump!.leaves_at) - Date.parse(b.jump!.leaves_at),
    )[0];
  const total = stops.length + (list?.done ?? 0);
  const shipsLost = fleet.filter(({ system }) => !system);
  return {
    toBuy: list && tonnes(stops.reduce((sum, one) => sum + one.tonnes, 0)),
    leaves: soonest
      ? { callsign: soonest.one.callsign, at: soonest.jump!.leaves_at }
      : null,
    way: way.length > 1 && start && !leftOut.length ? far : null,
    rows: [
      {
        id: 'stop',
        name: 'Where to buy',
        about:
          'The stops of your last search in Haul, or of the list you sent to EDMC, in their order.',
        count: stops.length ? counted(stops.length, 'stop') : 'none',
        note: leaves(
          list !== null &&
            list.done > 0 &&
            // Not "stops": Home and EDMC count where the goods go as one as well.
            `${figure(list.done)} of ${figure(total)} shops ${list.done === 1 ? 'is' : 'are'} done.`,
          unplaced(
            stops
              .filter(({ system }) => !system)
              .map(({ stop }) => stop.system),
          ),
        ),
      },
      {
        id: 'round',
        name: 'From stop to stop',
        about:
          'From where you are, by each stop, to where the goods go: the carrier that the load is for, or the building site.',
        count: way.length < 2 ? 'none' : leftOut.length ? 'in part' : far,
        note:
          way.length < 2
            ? null
            : leaves(
                !start
                  ? `It begins at stop ${onMap[0].stop.number}: it is not known where ${shopper ? `${shopper.name} is` : 'you are'}.`
                  : shopper && `It begins where ${shopper.name} was last seen.`,
                ...leftOut,
              ),
      },
      {
        id: 'carrier',
        name: 'Your carriers',
        about:
          'Where each was last seen, with the tonnes free in it. Hollow: where it has asked to jump to.',
        count: given.carriers
          ? fleet.length
            ? figure(fleet.length)
            : 'none'
          : null,
        note: given.carriers
          ? fleet.length === 0
            ? given.carriers.ready
              ? 'None known yet. Open Carrier Management in the game with EDMC running.'
              : 'Not ready on this site yet.'
            : leaves(
                ...shipsLost.map(({ one }) =>
                  one.system_id64
                    ? `${one.callsign} is in ${carrierSystem(one)}, which ED-Finder does not know the place of.`
                    : `${one.callsign} has not been seen yet: dock at it with EDMC running.`,
                ),
                !fleet.some(({ jump }) => jump) &&
                  'No jump is known. It shows with the plugin’s box “Tell ED-Finder where my fleet carrier is”.',
              )
          : null,
      },
      {
        id: 'waiting',
        signs: ['building'],
        share: 0.6,
        name: 'Builds that wait for goods',
        about:
          'The builds that count in Haul. The house fills with what has been brought.',
        count: given.builds
          ? sites.length
            ? figure(waits.length)
            : 'none'
          : null,
        note: unplaced(
          sites.filter(({ system }) => !system).map(({ name }) => name),
        ),
      },
    ],
    next,
    then,
    all: (
      [
        [
          'carrier',
          'Your carriers',
          fleet.flatMap((ship): Listed[] =>
            ship.system
              ? [
                  {
                    id64: ship.system.id64,
                    name: ship.one.callsign,
                    sign: 'carrier',
                    words: ship.system.name,
                    more: roomOf(ship),
                    pay: '',
                    copy: ship.system.name,
                  },
                ]
              : [],
          ),
        ],
        [
          'waiting',
          'Builds that wait for goods',
          sites.flatMap((one): Listed[] =>
            one.system
              ? [
                  {
                    id64: one.system.id64,
                    name: one.name,
                    sign: 'building',
                    share: one.share,
                    words: one.builds
                      .map((build) => buildNames(build).site)
                      .join(', '),
                    pay: tonnes(one.left),
                  },
                ]
              : [],
          ),
        ],
      ] as const
    ).flatMap(([id, name, rows]) =>
      rows.length ? [{ id, name, systems: [...rows] }] : [],
    ),
    marks: { marks, rings: [], path, lines: jumps, pointers, plane: null },
    drawing: {
      groups: starGroups(systems).map((group) =>
        group.name === starGroup(null).name
          ? { ...group, color: [178, 186, 198] }
          : group,
      ),
      systems: systems.map((system) => ({
        system,
        groups: [starGroup(system.star).name],
      })),
    },
    aim:
      given.settled && look.length
        ? fitting(
            aimAtAll(haulingAim(list?.id ?? null), look, given.phone ? 1.5 : 1),
            look,
          )
        : null,
    lines: cards,
    todo,
  };
}

/** "Tank for about 7 jumps of 500 ly", by Haul's own sum for a jump; null where it is not
 * known how full the tank is, or the carrier. */
function tankWords({
  fuel_t: tank,
  used_t: used,
}: Pick<HaulCarrierPlace, 'fuel_t' | 'used_t'>): string | null {
  if (tank == null || used == null) return null;
  const jumps = Math.floor(tank / jumpFuel(CARRIER_JUMP_LY, used, tank));
  return `Tank for about ${counted(jumps, 'jump')} of ${CARRIER_JUMP_LY} ly`;
}
