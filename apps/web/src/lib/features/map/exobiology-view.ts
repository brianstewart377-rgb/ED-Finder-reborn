/**
 * The Map's Exobiology view, from what the site and the browser say of one
 * commander: which systems have which sign, the key beside the map, where to go
 * next, and what a system's card says of them.
 *
 * Nothing here decides what a target, a sample on board, a lost one or life flown
 * past is: the Exobiology page's own code does (../exobiology), and this only puts
 * it in places. What asks the site is ./my-life.svelte.ts.
 */
import type {
  ExobiologyFlownPast,
  ExobiologyHolding,
  ExobiologyLostSample,
  ExobiologySample,
  ExobiologySellingPlaces,
  ExobiologySamplesOnMap,
  MyRoute,
} from '$lib/api/client';
import {
  alongTheTrip,
  placeInTrip,
} from '$lib/features/exobiology/along-the-trip';
import {
  allWithBonus,
  IF_ALL_THERE,
  listed,
  shortBody,
  wayWords,
} from '$lib/features/exobiology/exobiology';
import { bySystem, payMeans } from '$lib/features/exobiology/flown-past';
import { leg } from '$lib/features/exobiology/good-order';
import {
  lostBySystem,
  NOT_CHECKED_SHORT,
  NOT_KNOWN_SHORT,
  takenOf,
} from '$lib/features/exobiology/lost';
import {
  credits,
  olderInShort,
  placeOf,
} from '$lib/features/exobiology/my-samples';
import { allOnBoard } from '$lib/features/exobiology/renewed';
import { carrierFirst, carrierName } from '$lib/features/exobiology/selling';
import {
  NUMBERED,
  type TargetsOnMap,
  type TargetStop,
} from '$lib/galaxy-map/exo-targets';
import { aimAtAll, fitting, roundIt } from '$lib/galaxy-map/flight-log';
import type { MapAim } from '$lib/galaxy-map/GalaxyMap.svelte';
import {
  starGroups,
  starGroup,
  type MapDrawing,
  type MapSystem,
} from '$lib/galaxy-map/map-content';
import type { Mark, Marks } from '$lib/galaxy-map/marks/draw';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import { shortPlanet, type CardLine } from './card-lines';
import type { ExobiologyMark } from '$lib/persistence/storage';
import { apart, type Place } from '$lib/spatial/apart';
import { counted, figure, millions } from '$lib/words/figures';

/** The camera's key for all of the view, and for where they are in it. */
export const VIEW_AIM = 'view exobiology';
export const VIEW_ME_AIM = 'view exobiology me';
/** So many systems of a kind are on the map at most, and the key says so where
 * there are more. Of life flown past the site sends fifty by either order. */
export const MOST = { target: NUMBERED, aboard: 100, lost: 100, sold: 200 };
/** As many targets are under "Go to next". */
const NEXT = 5;
/** Alone, with no target and no known jump, so much around them is in view. */
const AROUND_LY = 60;

/** The lines of the key that have signs, and the circles. */
export const KEY_ROWS = [
  'target',
  'passed',
  'aboard',
  'lost',
  'sold',
  'rings',
] as const;
export type KeyRowId = (typeof KEY_ROWS)[number];

/** A line of the key: pressed, its signs go or come back. */
export type KeyRow<T extends string = KeyRowId> = Readonly<{
  id: T;
  name: string;
  /** Its signs, where they are not the one it is called by. */
  signs?: readonly SignId[];
  /** What it is, for its tooltip. */
  about: string;
  /** How many are on the map; none while it is not known. */
  count: string | null;
  /** What is not on the map, or why nothing is. */
  note: string | null;
  /** For a sign that fills. */
  share?: number;
}>;
/** A system with what is there, in the lists beside the map. */
export type Listed = Readonly<{
  id64: string;
  name: string;
  sign: SignId;
  number?: number;
  /** For a sign that fills. */
  share?: number;
  words: string;
  /** A second line under that. */
  more?: string;
  pay: string;
  /** What the key beside it copies, where that is not the name. */
  copy?: string;
}>;
export type ExobiologyView = Readonly<{
  aboard: string;
  buyer: string | null;
  rows: readonly KeyRow[];
  next: readonly Listed[];
  /** Where the trip in EDMC goes before the first of these: no target. */
  before: string | null;
  /** All that has a sign, line by line of the key. */
  all: readonly Readonly<{ id: KeyRowId; name: string; systems: Listed[] }>[];
  marks: Marks;
  /** The stars under the signs, each in the colour of its class. */
  drawing: MapDrawing;
  aim: MapAim | null;
  /** What the card of a system has of it, a line for each planet. */
  lines: ReadonlyMap<string, readonly CardLine[]>;
  /** What is to be done in it, for EDMC. */
  todo: ReadonlyMap<string, string>;
}>;

/** ``what``: the Exobiology page's own words of it, with the species. */
export type ViewTarget = TargetStop & Readonly<{ what?: string }>;

export type ViewGiven = Readonly<{
  /** Where the commander is that the page goes by, and the words beside it. */
  me: MapSystem | null;
  here: string;
  /** They were seen there no longer than a day ago. */
  isThere: boolean;
  /** How far their ship jumped lately; null where no journal says. */
  rangeLy: number | null;
  targets: readonly ViewTarget[];
  /** What EDMC has of the commander the page goes by, or null. Until that is known
   * (undefined) the targets wait, so that no number changes under them. */
  trip: Pick<MyRoute, 'kind' | 'stops' | 'done'> | null | undefined;
  marked: Readonly<Record<string, ExobiologyMark>>;
  /** Null until it is read, or where it could not be. */
  holding: ExobiologyHolding | null;
  /** Why some of it may be sold though their journals go on (as-of.ts). */
  maybeSold: string | null;
  onMap: ExobiologySamplesOnMap | null;
  passed: ExobiologyFlownPast | null;
  sell: ExobiologySellingPlaces | null;
  /** The lines of the key that are switched off. */
  off: ReadonlySet<KeyRowId>;
  /** It is known where they are, or that it is not: the first look can be had. */
  settled: boolean;
  /** More of it around what is looked at, for a map taller than wide. */
  room: number;
}>;

const NO_PLACES = 'Where your samples are could not be looked up just now.';

/** A list of targets, and whose: the commander it was found for. */
export type ViewTargets = Readonly<{
  stops: readonly ViewTarget[];
  whose: string | null;
}>;

/** The list the view goes by: the one the Exobiology page handed over, where that
 * was asked for or is still the newest, else the newest the browser keeps, which is
 * the one the front page names the next target from. */
export function targetsFor(
  handed: TargetsOnMap | null,
  newest: ViewTargets,
  marked: Readonly<Record<string, ExobiologyMark>>,
  asked: boolean,
): ViewTargets {
  const theirs = (handed?.targets ?? []).flatMap(
    ({ id64, name, what, stop }): ViewTarget[] => {
      const place = stop?.place ?? handed?.places[id64] ?? null;
      // Of a list kept in the tab before the map had this view.
      if (!stop)
        return [{ id64, name, known: false, place, planets: [], what }];
      const planets = stop.planets.filter(({ id }) => !marked[id]);
      if (!planets.length) return [];
      return [
        planets.length === stop.planets.length
          ? { ...stop, place, what }
          : { ...stop, place, planets },
      ];
    },
  );
  const same = newest.stops.every(({ id64 }) =>
    theirs.some((one) => one.id64 === id64),
  );
  return theirs.length && (asked || same)
    ? { stops: theirs, whose: handed?.whose ?? null }
    : newest;
}

const at = ({ x, y, z }: Place) => [x, y, z] as const;
/** "95 M", "2.9 M": a figure to choose by, and not to add up. */
const about = (amount: number): string =>
  amount >= 9_950_000 ? millions(amount, 0) : credits(amount);
const planetsOf = (names: readonly string[]): string =>
  `${names.length === 1 ? 'Planet' : 'Planets'} ${listed(names, 'and')}`;
const sumOf = (amounts: readonly number[]): number =>
  amounts.reduce((sum, one) => sum + one, 0);
/** What the map cannot show of a kind, in one sentence or two. */
const leaves = (...parts: (string | false | null)[]): string | null =>
  parts.filter(Boolean).join(' ') || null;
const unplaced = (many: number): string | false =>
  many > 0 &&
  `${counted(many, 'system')} ${many === 1 ? 'is' : 'are'} not on the map: nobody knows where ${many === 1 ? 'it is' : 'they are'}.`;

type Found = Omit<Listed, 'sign' | 'number'> &
  Readonly<{
    place: Place | null;
    /** The class of its main star, where the site says it. */
    star?: string | null;
    /** What the card says, a line for each planet; and what EDMC is to say. */
    card: readonly Omit<CardLine, 'sign' | 'number'>[];
    todo?: string;
  }>;

export function exobiologyView(given: ViewGiven): ExobiologyView {
  const { me, rangeLy, holding, onMap, passed, off } = given;
  const way = (place: Place | null): string => {
    if (!me || !place) return '';
    const ly = apart(me, place);
    return rangeLy
      ? wayWords(leg(me, place, rangeLy), ly < 0.05)
      : `${figure(ly, 1)} ly`;
  };
  const known = (id64: string) => onMap?.places[id64] ?? null;

  // -- targets ---------------------------------------------------------------
  // Less the planets where they have all of it on board by now, as the list itself
  // leaves them out.
  const left = (given.trip === undefined ? [] : given.targets).flatMap(
    (stop): ViewTarget[] => {
      const planets = stop.planets.filter(
        ({ name, genera }) =>
          !genera ||
          !allOnBoard(
            genera,
            (holding?.samples ?? []).filter(
              ({ body_name }) => body_name === `${stop.name} ${name}`,
            ),
          ),
      );
      if (planets.length === stop.planets.length) return [stop];
      return planets.length ? [{ ...stop, planets, what: undefined }] : [];
    },
  );
  // Along the trip that they fly, by the rule of the Exobiology page.
  const trip = alongTheTrip(
    given.trip ?? null,
    new Set(given.targets.map(({ id64 }) => id64)),
    new Set(left.map(({ id64 }) => id64)),
  );
  /** The next stop of it, where that is none of these targets. */
  const goes = trip
    ? trip.elsewhere
    : given.trip?.kind === 'trip'
      ? given.trip.stops[given.trip.done]
      : null;
  const open = trip
    ? left.toSorted(
        (one, other) =>
          placeInTrip(trip, one.id64) - placeInTrip(trip, other.id64),
      )
    : left;
  /** Who is at one of them does what is worth a landing there first, and the numbers
   * stay, as the Exobiology page has it. A trip leads before that. */
  const leads =
    given.isThere && !trip?.ahead.length
      ? open.find(
          ({ id64, planets }) =>
            id64 === me?.id64 &&
            planets.some(({ worth_landing }) => worth_landing),
        )
      : undefined;
  const numbered = open.filter((stop, n) => n < MOST.target || stop === leads);
  const targets = numbered.map((stop): Found => {
    const worth = sumOf(stop.planets.map(({ worth_cr }) => worth_cr));
    const where = stop.planets.length
      ? planetsOf(stop.planets.map(({ name }) => name))
      : 'Target';
    const pay = worth ? about(worth) : '';
    const average = stop.known ? 'on average' : IF_ALL_THERE;
    const means = pay && `${pay} ${average}`;
    return {
      id64: stop.id64,
      name: stop.name,
      place: stop.place ?? null,
      star: stop.main_star,
      words: where,
      pay,
      card: stop.planets.length
        ? stop.planets.map(({ name, worth_cr }) => ({
            title: name,
            planet: name,
            says: [],
            ...(worth_cr ? { pay: about(worth_cr), means: average } : {}),
          }))
        : [
            {
              title: 'Target',
              planet: null,
              says: stop.what ? [stop.what] : [],
            },
          ],
      todo: stop.what ?? [where, means].filter(Boolean).join(', '),
    };
  });
  const isTarget = new Set(targets.map(({ id64 }) => id64));

  // -- what was lost, and is there to be taken again -------------------------
  const losses = new Map<
    string,
    { name: string; kinds: string[]; cr: number }
  >();
  const lostSamples = takenOf(holding).flatMap(({ samples }) =>
    samples.filter((one) => !one.taken_again),
  );
  for (const death of takenOf(holding))
    for (const system of lostBySystem(death)) {
      if (system.left === 0) continue;
      const one = losses.get(system.id64) ?? {
        name: system.called,
        kinds: [],
        cr: 0,
      };
      losses.set(system.id64, one);
      one.cr += system.leftCr;
      one.kinds.push(
        ...system.planets.flatMap(({ planet, kinds }) =>
          kinds
            .filter(({ again }) => !again)
            .map(({ name }) => (planet ? `${name} on ${lower(planet)}` : name)),
        ),
      );
    }
  const lost = [...losses]
    .toSorted(([, one], [, other]) => other.cr - one.cr)
    .map(([id64, one]): Found => {
      const place = known(id64);
      const what = listed([...new Set(one.kinds)], 'and');
      return {
        id64,
        name: place?.name ?? one.name,
        place,
        words: what,
        pay: about(one.cr),
        card: byPlanet(
          lostSamples.filter(({ system_id64 }) => system_id64 === id64),
          'lost when you died: take it again',
        ),
        todo: `Sample again: ${what}`,
      };
    });

  // -- on board, the best paid first as the site gives them ------------------
  const carried = new Map<
    string,
    { name: string; kinds: string[]; cr: number }
  >();
  for (const sample of holding?.samples ?? []) {
    const { system, planet } = placeOf(sample);
    const one = carried.get(sample.system_id64) ?? {
      name: system,
      kinds: [],
      cr: 0,
    };
    carried.set(sample.system_id64, one);
    one.cr += sample.worth_cr;
    one.kinds.push(planet ? `${sample.name} on ${lower(planet)}` : sample.name);
  }
  const aboard = [...carried].map(([id64, one]): Found => {
    const place = known(id64);
    const what = listed(one.kinds, 'and');
    return {
      id64,
      name: place?.name ?? one.name,
      place,
      words: what,
      pay: about(one.cr),
      card: byPlanet(
        (holding?.samples ?? []).filter(
          ({ system_id64 }) => system_id64 === id64,
        ),
        'on board, not sold',
      ),
    };
  });

  // -- life flown past: not where a sign says more of the same planet --------
  const spoken = new Set(
    [...(holding?.samples ?? []), ...lostSamples].map(
      ({ body_name }) => body_name,
    ),
  );
  const flown = passed?.planets ?? [];
  const placeBy = new Map(flown.map((one) => [one.system.id64, one] as const));
  const past = bySystem(
    flown.filter(
      ({ system, target }) =>
        !isTarget.has(system.id64) && !spoken.has(target.body_name),
    ),
    given.marked,
  ).map((system): Found => {
    const names = system.planets.map((one) => shortBody(one, system.name));
    return {
      id64: system.id64,
      name: system.name,
      place: placeBy.get(system.id64)?.place ?? null,
      star: placeBy.get(system.id64)?.main_star,
      words: planetsOf(names),
      pay: about(system.worthCr),
      card: system.planets.map((one) => ({
        title: shortBody(one, system.name),
        planet: shortBody(one, system.name),
        says: [`You flew past it on ${system.passedOn}`],
        ...(one.evidence === 'known' || !system.known
          ? {
              pay: about(system.known ? one.pay_cr : allWithBonus([one])),
              means: payMeans(system),
            }
          : {}),
      })),
      todo: `${planetsOf(names)}, ${about(system.worthCr)} ${payMeans(system)}`,
    };
  });

  // -- sampled and sold, the newest first -----------------------------------
  const theirs = (onMap?.sold ?? []).filter(
    ({ journal_fid }) =>
      !holding?.journal_fid || journal_fid === holding.journal_fid,
  );
  const soldIn = [...new Set(theirs.flatMap(({ systems }) => systems))];
  const soldTotal = sumOf(theirs.map(({ systems_total }) => systems_total));
  const sold = soldIn.map((id64): Found => {
    const place = known(id64);
    return {
      id64,
      name: place?.name ?? '',
      place,
      words: '',
      pay: '',
      card: [{ title: 'Sampled and sold', planet: null, says: [] }],
    };
  });

  // -- where to sell ---------------------------------------------------------
  const buyer = given.sell && nearest(given.sell, me);

  // -- together --------------------------------------------------------------
  const onTheMap = (found: readonly Found[], most: number) =>
    found.slice(0, most).filter((one) => one.place !== null);
  const signs = {
    target: onTheMap(targets, Infinity),
    lost: onTheMap(lost, MOST.lost),
    aboard: onTheMap(aboard, MOST.aboard),
    passed: onTheMap(past, Infinity),
    sold: onTheMap(sold, MOST.sold),
  };
  const older = (holding?.older ?? []).filter((one) => one.samples_total > 0);
  /** What a death took was not worked out in time. */
  const notKnown = (holding?.taken_not_known ?? []).length > 0;
  /** The samples came, and where they are did not. */
  const noPlaces =
    !onMap && (aboard.length > 0 || lost.length > 0) && NO_PLACES;
  const missing = (found: readonly Found[], most: number): number =>
    !onMap && found !== past && found !== targets
      ? 0
      : found.slice(0, most).filter((one) => one.place === null).length;
  const number = (one: Found): number =>
    open.findIndex(({ id64 }) => id64 === one.id64) + 1;
  const RANK = { target: 1, lost: 2, aboard: 3, passed: 4, sold: 6 };
  const shown = (Object.keys(signs) as (keyof typeof signs)[]).flatMap((id) =>
    off.has(id)
      ? []
      : signs[id].map((one, place): Mark => ({
          id64: one.id64,
          at: at(one.place!),
          sign: id,
          ...(id === 'target' ? { number: number(one) } : {}),
          name: one.name,
          more: [one.words, one.pay].filter(Boolean).join(' · '),
          rank: RANK[id] + place / 1000,
          named: id === 'target' || id === 'lost',
        })),
  );
  const toSell: Mark[] = buyer?.place
    ? [
        {
          id64: buyer.id64,
          at: at(buyer.place),
          sign: 'sell',
          name: buyer.called,
          more: 'Sell samples here',
          rank: 0.5,
          named: true,
        },
      ]
    : [];
  const own: Mark[] = me
    ? [
        {
          id64: me.id64,
          at: at(me),
          sign: 'me',
          name: me.name,
          more: given.here,
          rank: 0,
          named: true,
        },
      ]
    : [];

  const lines = new Map<string, CardLine[]>();
  const todo = new Map<string, string>();
  const put = (id64: string, more: readonly CardLine[]) =>
    lines.set(id64, [...(lines.get(id64) ?? []), ...more]);
  if (buyer)
    put(buyer.id64, [
      {
        sign: 'sell',
        title: `${buyer.called[0].toLocaleUpperCase('en-GB')}${buyer.called.slice(1)}`,
        planet: null,
        says: ['Buys samples'],
      },
    ]);
  for (const id of ['target', 'lost', 'aboard', 'passed', 'sold'] as const)
    for (const one of signs[id]) {
      put(
        one.id64,
        one.card.map((line) => ({
          ...line,
          sign: id,
          ...(id === 'target'
            ? {
                number: number(one),
                title: line.planet
                  ? `Target ${number(one)}: ${line.title}`
                  : `Target ${number(one)}`,
              }
            : {}),
        })),
      );
      if (one.todo && !todo.has(one.id64)) todo.set(one.id64, one.todo);
    }

  const starOf = (id64: string): string | null =>
    known(id64)?.star ??
    [...targets, ...past].find((one) => one.id64 === id64 && one.star)?.star ??
    null;
  // Each system once, with the class of its main star. A target kept in the browser from
  // before the site said that has none.
  const systems: MapSystem[] = [
    ...new Map(
      [
        ...(me ? [me] : []),
        ...(buyer?.place
          ? [{ ...buyer.place, id64: buyer.id64, name: buyer.system }]
          : []),
        ...(Object.keys(signs) as (keyof typeof signs)[]).flatMap((id) =>
          off.has(id)
            ? []
            : signs[id].map(({ id64, name, place }) => ({
                ...place!,
                id64,
                name,
              })),
        ),
      ].map(({ id64, name, x, y, z }) => [
        id64,
        { id64, name, x, y, z, star: starOf(id64) },
      ]),
    ).values(),
  ];

  const row = (
    id: KeyRowId,
    name: string,
    words: string,
    many: number | null,
    note: string | null,
  ): KeyRow => ({
    id,
    name,
    about: words,
    count: many === null ? null : many === 0 ? 'none' : figure(many),
    note,
  });
  return {
    aboard: !holding
      ? '…'
      : holding.samples_total === 0
        ? older.length
          ? 'not known'
          : 'Nothing'
        : `${holding.samples_without_price > 0 || older.length ? 'at least ' : ''}${credits(holding.samples_cr)}`,
    buyer: buyer ? buyer.far : null,
    rows: [
      row(
        'target',
        'Targets',
        'The first ten of your list in Exobiology, with the same numbers.',
        given.trip === undefined ? null : signs.target.length,
        leaves(
          open.length > MOST.target &&
            `The first ${MOST.target} of ${open.length}. The rest are in Exobiology.`,
          unplaced(missing(targets, Infinity)),
        ),
      ),
      row(
        'passed',
        'Life you flew past',
        'Your journals count life there and have no sample of yours from it.',
        passed && signs.passed.length,
        leaves(
          passed !== null &&
            passed.total > passed.planets.length &&
            `The ${passed.listed} best paid and the ${passed.listed} nearest, of ${counted(passed.total, 'planet')}.`,
          passed?.complete === false &&
            'There are more in your journals than were looked at.',
          unplaced(missing(past, Infinity)),
        ),
      ),
      row(
        'aboard',
        'Sampled, on board',
        'Sampled and not sold yet. It is gone if you die.',
        holding && (holding.samples_total === 0 || onMap)
          ? signs.aboard.length || (older.length ? null : 0)
          : null,
        leaves(
          noPlaces,
          older.length > 0 && olderInShort(older),
          holding?.not_checked === true && NOT_CHECKED_SHORT,
          aboard.length > 0 && given.maybeSold,
          aboard.length > MOST.aboard &&
            `The ${MOST.aboard} best paid of ${figure(aboard.length)} systems.`,
          unplaced(missing(aboard, MOST.aboard)),
        ),
      ),
      row(
        'lost',
        'Lost, take it again',
        'You died with these unsold. They are there to be sampled again.',
        holding && (lost.length === 0 || onMap)
          ? signs.lost.length || (notKnown ? null : 0)
          : null,
        leaves(
          notKnown && NOT_KNOWN_SHORT,
          lost.length > MOST.lost &&
            `The ${MOST.lost} best paid of ${figure(lost.length)} systems.`,
          unplaced(missing(lost, MOST.lost)),
        ),
      ),
      row(
        'sold',
        'Sampled and sold',
        'Done: you have been paid for these.',
        holding && onMap && signs.sold.length,
        leaves(
          // Said once: under what is on board, where there is any.
          holding !== null && !onMap && !noPlaces && NO_PLACES,
          soldTotal > Math.min(MOST.sold, soldIn.length) &&
            `The newest ${figure(Math.min(MOST.sold, soldIn.length))} of ${figure(soldTotal)} systems.`,
          unplaced(missing(sold, MOST.sold)),
        ),
      ),
      {
        id: 'rings',
        name: 'How far a jump goes',
        about:
          'A circle for one jump and for two from where you are, by the longest jump you made lately in this ship.',
        count: rangeLy ? `${figure(rangeLy, 1)} ly` : 'not known',
        note:
          rangeLy || !given.settled
            ? null
            : !me
              ? 'Where you are is not known, so no circle is drawn.'
              : 'Your journals have no jump of the last 30 days, so no circle is drawn.',
      },
    ],
    before: goes && goes.system_id64 !== me?.id64 ? goes.system : null,
    next: targets
      .toSorted(
        (one, other) =>
          Number(other.id64 === leads?.id64) - Number(one.id64 === leads?.id64),
      )
      .slice(0, NEXT)
      .map((one) => ({
        id64: one.id64,
        name: one.name,
        sign: 'target',
        number: number(one),
        words: way(one.place) || one.words,
        pay: one.pay,
      })),
    all: (
      [
        ['target', 'Targets'],
        ['passed', 'Life you flew past'],
        ['aboard', 'Sampled, on board'],
        ['lost', 'Lost, take it again'],
        ['sold', 'Sampled and sold'],
      ] as const
    ).flatMap(([id, name]) =>
      off.has(id) || !signs[id].length
        ? []
        : [
            {
              id,
              name,
              systems: signs[id].map((one): Listed => ({
                id64: one.id64,
                name: one.name,
                sign: id,
                ...(id === 'target' ? { number: number(one) } : {}),
                words: [one.words, way(one.place)].filter(Boolean).join(' · '),
                pay: one.pay,
              })),
            },
          ],
    ),
    marks: {
      marks: [...own, ...toSell, ...shown],
      rings:
        me && rangeLy && !off.has('rings')
          ? [1, 2].map((jumps) => ({
              at: at(me),
              radius: jumps * rangeLy,
              words:
                jumps === 1
                  ? `1 jump · ${figure(rangeLy, 1)} ly`
                  : `${jumps} jumps`,
            }))
          : [],
      pointers: buyer?.place
        ? [
            {
              at: at(buyer.place),
              sign: 'sell',
              words: `Sell at ${buyer.called} · ${buyer.far}`,
            },
          ]
        : [],
      plane: me?.y ?? null,
    },
    drawing: {
      // One that is not known is grey, and not in the colour of a hot star.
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
    aim: given.settled ? look(given, signs.target, shown) : null,
    lines,
    todo,
  };
}

/** Them and their targets in one view. With none, what two jumps reach; where nobody
 * knows where they are, all that has a sign. */
function look(
  { me, rangeLy, room }: ViewGiven,
  targets: readonly Found[],
  shown: readonly Mark[],
): MapAim | null {
  const places: Place[] = targets.map(({ place }) => place!);
  const round: Place[] = [];
  if (me) {
    places.push(me);
    const reach = targets.length ? 0 : rangeLy ? 2 * rangeLy : AROUND_LY;
    if (reach) round.push(...roundIt(me, reach));
    if (reach)
      places.push({ ...me, x: me.x - reach }, { ...me, x: me.x + reach });
  } else if (!targets.length)
    places.push(...shown.map(({ at: [x, y, z] }) => ({ x, y, z })));
  return fitting(aimAtAll(VIEW_AIM, places, room), [...places, ...round]);
}

/** The samples of one system, a line for each planet: which kinds, and their pay. */
function byPlanet(
  samples: readonly (ExobiologySample | ExobiologyLostSample)[],
  fate: string,
): Found['card'] {
  const planets = new Map<string, typeof samples>();
  for (const one of samples) {
    const { planet } = placeOf(one);
    planets.set(planet, [...(planets.get(planet) ?? []), one]);
  }
  return [...planets].map(([planet, here]) => {
    const name = shortPlanet(planet);
    const pays = sumOf(here.map(({ worth_cr }) => worth_cr));
    return {
      title: name ?? 'Planet not known',
      planet: name,
      says: [
        `${listed([...new Set(here.map(({ name: kind }) => kind))], 'and')}, ${here.some(({ finished }) => finished) ? fate : 'begun and not finished'}`,
      ],
      ...(pays > 0 ? { pay: about(pays) } : {}),
    };
  });
}

const lower = (text: string): string =>
  text.replace(/^(Planets?)\b/u, (word) => word.toLowerCase());

/** The nearest place that buys samples, as My samples names it: their own carrier
 * where that is as near. Its distance is from where they are now. */
function nearest(places: ExobiologySellingPlaces, me: MapSystem | null) {
  const mine = carrierFirst(places) ? places.carrier! : null;
  const one = mine ?? places.nearest;
  if (!one) return null;
  const ly = me && one.place ? apart(me, one.place) : one.distance_ly;
  return {
    id64: one.system.id64,
    system: one.system.name,
    called: mine ? carrierName(mine) : places.nearest!.name,
    place: one.place ?? null,
    far: `${figure(ly, ly < 100 ? 1 : 0)} ly`,
  };
}
