/**
 * The Map's Exploring view, from what the site says of one commander's journals of some
 * days: the way they flew, which systems have which sign, the key beside the map, and
 * what is worth going back for.
 *
 * What was found first, what is not finished and what is worth a map is the site's to
 * say (apps/api/src/edfinder_api/journal/on_map.py); this only puts it in places and in
 * words. What asks the site is ./my-exploring.svelte.ts.
 */
import type { OnMapFound, RareStars } from '$lib/api/client';
import { shortBody } from '$lib/features/exobiology/exobiology';
import { credits } from '$lib/features/exobiology/my-samples';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';
import { aimAtAll, dayInWords, fitting } from '$lib/galaxy-map/flight-log';
import type { MapAim } from '$lib/galaxy-map/GalaxyMap.svelte';
import {
  starGroup,
  starGroups,
  type MapDrawing,
  type MapSystem,
} from '$lib/galaxy-map/map-content';
import type { Label, Mark, Marks, Path } from '$lib/galaxy-map/marks/draw';
import { apart } from '$lib/spatial/apart';
import { counted, figure, LANGUAGE } from '$lib/words/figures';
import { worthInWords, type CardLine } from './card-lines';
import type { KeyRow, Listed } from './exobiology-view';
import {
  nearestOfEach,
  RARE,
  rareInWords,
  rareLine,
  rareNote,
  rareSystems,
  rareToDo,
  type NearAsked,
  type RareSystemHere,
} from './rare-stars';

/** What the view is of: the last thirty days, a year, or a trip by its number. */
export const THIRTY_DAYS = '30-days';
export const isYear = (span: string): boolean => /^\d{4}$/u.test(span);

/** The camera's key: another time is another look. */
export const exploringAim = (span: string): string => `view exploring ${span}`;
/** So many are under "Worth going back for". */
const NEXT = 5;
/** The whole way is looked at from well above, as a chart is. */
const FROM_ABOVE = 62;

export const EXPLORING_ROWS = [
  'way',
  'first',
  'unfinished',
  'map-it',
  'rare',
  'nebulae',
] as const;
export type ExploringRowId = (typeof EXPLORING_ROWS)[number];

export type ExploringView = Readonly<{
  lightYears: string;
  firsts: string;
  /** "21 November to 20 December 2026". */
  days: string;
  rows: readonly KeyRow<ExploringRowId>[];
  /** Planets worth a map and then systems not finished, the nearest first. */
  next: readonly Listed[];
  /** The nearest neutron star, black hole, white dwarf and Earth-like world known. */
  rare: readonly Listed[];
  all: readonly Readonly<{
    id: ExploringRowId;
    name: string;
    systems: Listed[];
  }>[];
  marks: Marks;
  drawing: MapDrawing;
  aim: MapAim | null;
  lines: ReadonlyMap<string, readonly CardLine[]>;
  todo: ReadonlyMap<string, string>;
}>;

export type ExploringGiven = Readonly<{
  me: MapSystem | null;
  here: string;
  span: string;
  /** Null until it is read, or where there is nothing to read. */
  found: OnMapFound | null;
  /** The site's list of rare stars round them, and how that stands. */
  near: RareStars | null;
  nearAsked: NearAsked;
  /** The system it was asked for. */
  nearWhere: string | null;
  /** The names of the nebulae; null until they are there. */
  nebulae: readonly Label[] | null;
  nebulaeFailed: boolean;
  off: ReadonlySet<ExploringRowId>;
  /** More around what is looked at, for a map taller than wide. */
  room: number;
}>;

/** "21 November to 20 December 2026", "8 to 25 November 2026", "28 December 2026 to 3 January 2027". */
export function daysInWords(first: string, last: string): string {
  const day = (one: string, year: boolean) =>
    dayInWords(one, {
      day: 'numeric',
      month: 'long',
      ...(year ? { year: 'numeric' } : {}),
    });
  if (first === last) return day(first, true);
  if (first.slice(0, 7) === last.slice(0, 7))
    return `${Number(first.slice(8))} to ${day(last, true)}`;
  return `${day(first, first.slice(0, 4) !== last.slice(0, 4))} to ${day(last, true)}`;
}

const at = ({ x, y, z }: { x: number; y: number; z: number }) =>
  [x, y, z] as const;
const leaves = (...parts: (string | false | null)[]): string | null =>
  parts.filter(Boolean).join(' ') || null;
const unplaced = (many: number): string | false =>
  many > 0 &&
  `${counted(many, 'system')} ${many === 1 ? 'is' : 'are'} not on the map: your journals do not say where ${many === 1 ? 'it is' : 'they are'}.`;

function wayOf(found: OnMapFound): Path {
  const points = found.way.flatMap((line) =>
    line.map(([x, y, z, when], n) => ({
      at: [x, y, z] as const,
      when,
      joined: n > 0,
    })),
  );
  const [oldest, newest] = [points[0]?.when ?? 0, points.at(-1)?.when ?? 0];
  return {
    points: points.map(({ at: place, when, joined }) => ({
      at: place,
      joined,
      age: (newest - when) / Math.max(newest - oldest, 1),
    })),
    from: points.length > 1 ? 'Where it began' : null,
  };
}

export function exploringView(given: ExploringGiven): ExploringView {
  const { me, found, off } = given;
  const rares = new Map(
    rareSystems(given.near, found).map((one) => [one.id64, one]),
  );
  const placeOf = (id64: string) => {
    const rare = rares.get(id64);
    return (
      found?.places[id64] ??
      (rare?.place ? { ...rare.place, name: rare.name, star: rare.star } : null)
    );
  };
  const nameOf = (id64: string) => placeOf(id64)?.name ?? `System ${id64}`;
  const far = (id64: string): number | null => {
    const place = placeOf(id64);
    return me && place ? apart(me, place) : null;
  };
  const away = (id64: string): string => {
    const ly = far(id64);
    return ly === null ? '' : `${figure(ly, ly < 100 ? 1 : 0)} ly`;
  };
  const worth = (found?.worth.shown ?? []).map((one) => ({
    ...one,
    planet: one.body_name
      ? shortBody({ body_name: one.body_name }, nameOf(one.system_id64))
      : 'A planet',
    pay: credits(one.adds_cr),
  }));
  const first = found?.first.shown ?? [];
  const left = found?.unfinished.shown ?? [];
  const toFind = (one: (typeof left)[number]): string =>
    `${one.left} of ${counted(one.bodies, 'body', 'bodies')} left to find`;

  type Item = Listed & Readonly<{ rank: number }>;
  const rareItem = (
    { id64, kinds }: RareSystemHere,
    sign: Listed['sign'],
  ): Listed => ({
    id64,
    name: nameOf(id64),
    sign,
    words: kinds.map(rareInWords).join(', '),
    pay: '',
  });
  const items: Record<Exclude<ExploringRowId, 'way' | 'nebulae'>, Item[]> = {
    first: first.map(({ system_id64: id64, bodies }, n) => ({
      id64,
      name: nameOf(id64),
      sign: 'first',
      words: `${counted(bodies, 'body', 'bodies')} found first`,
      pay: '',
      rank: 4 + n / 1000,
    })),
    unfinished: left.map((one, n) => ({
      id64: one.system_id64,
      name: nameOf(one.system_id64),
      sign: 'unfinished',
      words: toFind(one),
      pay: '',
      rank: 3 + n / 1000,
    })),
    // One sign for a system, with its best planet.
    'map-it': worth
      .filter(
        ({ system_id64 }, n) =>
          worth.findIndex((one) => one.system_id64 === system_id64) === n,
      )
      .map((one, n) => ({
        id64: one.system_id64,
        name: nameOf(one.system_id64),
        sign: 'map-it',
        words: worth
          .filter(({ system_id64 }) => system_id64 === one.system_id64)
          .map((each) => `${each.planet}: ${lower(worthInWords(each))}`)
          .join('; '),
        pay: one.pay,
        rank: 2 + n / 1000,
      })),
    rare: [...rares.values()].map((one, n) => ({
      ...rareItem(one, one.kinds[0].kind),
      rank: 5 + n / 1000,
    })),
  };
  const kinds = Object.keys(items) as (keyof typeof items)[];
  const onTheMap = (id: keyof typeof items) =>
    items[id].filter(({ id64 }) => placeOf(id64));
  const marks = kinds.flatMap((id) =>
    off.has(id)
      ? []
      : onTheMap(id).flatMap((one) =>
          // A rare system has a sign for each kind of thing in it.
          (id === 'rare'
            ? rares.get(one.id64)!.kinds.map(({ kind }) => kind)
            : [one.sign]
          ).map((sign): Mark => ({
            id64: one.id64,
            at: at(placeOf(one.id64)!),
            sign,
            name: one.name,
            more: [one.words, one.pay].filter(Boolean).join(' · '),
            rank: one.rank,
            named: false,
          })),
        ),
  );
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
  const put = (id64: string, line: CardLine, words: string) => {
    lines.set(id64, [...(lines.get(id64) ?? []), line]);
    if (!todo.has(id64)) todo.set(id64, wordsForAStop(words));
  };
  for (const one of worth)
    put(
      one.system_id64,
      {
        sign: 'map-it',
        title: one.planet,
        planet: one.planet,
        says: [worthInWords(one)],
        pay: one.pay,
        means: 'for the map',
      },
      `Map ${one.planet}: ${lower(worthInWords(one))}, ${one.pay}`,
    );
  for (const one of left)
    put(
      one.system_id64,
      {
        sign: 'unfinished',
        title: toFind(one),
        planet: null,
        says: ['Open the full spectrum scanner there again'],
      },
      `Full spectrum scanner: ${toFind(one)}`,
    );

  for (const { id64, kinds } of rares.values())
    for (const one of kinds) put(id64, rareLine(one), rareToDo(one));

  // -- worth going back for ----------------------------------------------------
  const nearest = (id: keyof typeof items): Listed[] =>
    off.has(id)
      ? []
      : onTheMap(id)
          .map((one) => ({ one, ly: far(one.id64) ?? 0 }))
          .toSorted((a, b) => a.ly - b.ly || a.one.rank - b.one.rank)
          .map(({ one }) => one);
  const next: Listed[] = [];
  for (const one of [...nearest('map-it'), ...nearest('unfinished')])
    if (next.length < NEXT && !next.some(({ id64 }) => id64 === one.id64))
      next.push({
        ...one,
        words: [one.words, away(one.id64)].filter(Boolean).join(' · '),
      });

  const signed = new Set(marks.map(({ id64 }) => id64));
  const systems: MapSystem[] = [
    ...(me ? [{ ...me, star: me.star ?? placeOf(me.id64)?.star ?? null }] : []),
    ...[...signed]
      .filter((id64) => id64 !== me?.id64)
      .map((id64) => {
        const { x, y, z, star } = placeOf(id64)!;
        return { id64, name: nameOf(id64), x, y, z, star };
      }),
  ];
  const path = found && !off.has('way') ? wayOf(found) : null;
  const whole: readonly { x: number; y: number; z: number }[] = [
    ...(found?.way.flat().map(([x, y, z]) => ({ x, y, z })) ?? []),
    ...Object.values(found?.places ?? {}),
    ...(me ? [me] : []),
  ];
  const aim = found
    ? fitting(
        aimAtAll(exploringAim(given.span), whole, given.room * 0.58),
        [
          ...(path?.points ?? []).map(({ at }) => at),
          ...marks.map(({ at }) => at),
        ].map(([x, y, z]) => ({ x, y, z })),
      )
    : null;

  const row = (
    id: ExploringRowId,
    name: string,
    about: string,
    count: string | null,
    note: string | null,
    signs?: KeyRow['signs'],
  ): KeyRow<ExploringRowId> => ({ id, name, about, count, note, signs });
  const many = (number: number | undefined): string | null =>
    number === undefined ? null : number === 0 ? 'none' : figure(number);
  const missing = (id: keyof typeof items) =>
    items[id].length - onTheMap(id).length;
  const newest = (shown: number, all: number | undefined): string | false =>
    all !== undefined &&
    all > shown &&
    `The newest ${figure(shown)} of ${figure(all)} are on the map.`;
  const { first: firsts, unfinished, worth: worths } = found ?? {};

  return {
    lightYears: found ? figure(found.light_years) : '…',
    firsts: firsts ? figure(firsts.bodies) : '…',
    days: found ? daysInWords(found.first_day, found.last_day) : '',
    rows: [
      row(
        'way',
        'Where you flew',
        'The newest part is bright and wide, the oldest is faint.',
        found && counted(found.jumps, 'jump'),
        found &&
          leaves(
            found.from_day !== found.first_day &&
              `From ${dayInWords(found.from_day, { day: 'numeric', month: 'long', year: 'numeric' })} on: with the days before it there is more than ED-Finder reads at once. Those days are in the Flight log.`,
            found.gaps > 0 &&
              `${found.gaps === 1 ? 'One part' : `${figure(found.gaps)} parts`} of the way ${found.gaps === 1 ? 'is' : 'are'} not in your journals: the line has a gap there.`,
            found.carrier_jumps > 0 &&
              `${figure(found.carrier_jumps)} of the jumps ${found.carrier_jumps === 1 ? 'was' : 'were'} on a carrier, and not in the light years.`,
          ),
      ),
      row(
        'first',
        'Found first by you',
        'Systems with a star or planet that nobody had found before you, by what the game said when you scanned it.',
        many(firsts?.systems) ?? null,
        leaves(
          newest(first.length, firsts?.systems),
          !!firsts?.looked_up_to &&
            `A body you found before these days counts here too, if you scanned it again after ${dayOf(firsts.looked_up_to)} with its first scan still unsold.`,
          unplaced(missing('first')),
        ),
      ),
      row(
        'unfinished',
        'Not finished',
        'You opened the full spectrum scanner there and left before every star and planet was found. Fly there and open it again. Where you only passed through there is no sign.',
        many(unfinished?.systems) ?? null,
        unfinished
          ? leaves(
              newest(left.length, unfinished.systems),
              unfinished.not_counted > 0 &&
                `Of ${counted(unfinished.not_counted, 'more system')} your journals do not say how many bodies there are.`,
              unfinished.not_looked_up > 0 &&
                `${counted(unfinished.not_looked_up, 'older system')} ${unfinished.not_looked_up === 1 ? 'was' : 'were'} not looked at.`,
              unplaced(missing('unfinished')),
            )
          : null,
      ),
      row(
        'map-it',
        'Worth mapping',
        'Planets you scanned that nobody had mapped, where the map alone pays 2 million or more. The plugin goes by the same sum. Somebody else may have mapped one since.',
        many(worths?.planets) ?? null,
        leaves(
          worths !== undefined &&
            worths.planets > worth.length &&
            `The best paid ${figure(worth.length)} of ${figure(worths.planets)} are on the map.`,
          unplaced(missing('map-it')),
        ),
      ),
      row(
        'rare',
        'Rare stars and worlds',
        'Neutron stars, black holes, white dwarfs and Earth-like worlds: near you the nearest 50 of each from ED-Finder’s list, and anywhere those you scanned yourself. The list goes as far as 500 ly from where people live.',
        rareCount(given, onTheMap('rare').length),
        leaves(
          found !== null &&
            !(off.has('rare') && !given.near) &&
            rareNote(me, given.near, given.nearAsked, given.nearWhere),
          found !== null &&
            found.rare.systems > found.rare.shown.length &&
            `Of those you scanned the newest ${figure(found.rare.shown.length)} of ${figure(found.rare.systems)}.`,
          unplaced(missing('rare')),
        ),
        RARE,
      ),
      row(
        'nebulae',
        'Names of nebulae',
        'The names are the map’s own. Each comes where the map is near enough to draw its nebula.',
        given.nebulae
          ? figure(given.nebulae.length)
          : given.nebulaeFailed
            ? 'not read'
            : off.has('nebulae')
              ? ''
              : null,
        given.nebulaeFailed
          ? 'Just now the map’s names could not be read.'
          : nearestNebula(given),
      ),
    ],
    next,
    rare: off.has('rare')
      ? []
      : nearestOfEach([...rares.values()], me).map(({ system, one, ly }) => ({
          ...rareItem({ ...system, kinds: [one] }, one.kind),
          words: `${rareInWords(one)} · ${ly < 0.05 ? 'here' : `${figure(ly, ly < 100 ? 1 : 0)} ly`}`,
        })),
    all: (
      [
        ['map-it', 'Worth mapping'],
        ['unfinished', 'Not finished'],
        ['first', 'Found first by you'],
        ['rare', 'Rare stars and worlds'],
      ] as const
    ).flatMap(([id, name]) =>
      off.has(id) || !onTheMap(id).length
        ? []
        : [
            {
              id,
              name,
              systems: onTheMap(id).map((one): Listed => ({
                ...one,
                words: [one.words, away(one.id64)].filter(Boolean).join(' · '),
              })),
            },
          ],
    ),
    marks: {
      marks: [...own, ...marks],
      rings: [],
      path,
      pointers: [],
      labels: off.has('nebulae') ? [] : (given.nebulae ?? []),
      plane: null,
    },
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
    aim: aim && { ...aim, pitch: FROM_ABOVE },
    lines,
    todo,
  };
}

const dayOf = (time: string): string =>
  new Date(time).toLocaleDateString(LANGUAGE, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** How many have a sign. With none it is never said that there is none. */
function rareCount(
  { found, near, nearAsked, me, off }: ExploringGiven,
  many: number,
): string | null {
  if (off.has('rare') && !near) return '';
  if (many > 0) return figure(many);
  return (me && nearAsked === 'waiting') || !found
    ? null
    : near?.kept && near.searched_ly > 0
      ? 'none known'
      : 'not known';
}

function nearestNebula({ me, nebulae }: ExploringGiven): string | null {
  if (!me || !nebulae?.length) return null;
  const [first] = nebulae
    .map(({ words, at: [x, y, z] }) => ({ words, ly: apart(me, { x, y, z }) }))
    .toSorted((one, other) => one.ly - other.ly);
  return `The nearest to you: ${first.words}, ${figure(first.ly, 0)} ly.`;
}

/** "Water world" within a sentence; "Earth-like" keeps its letter. */
const lower = (text: string): string =>
  text.startsWith('Earth') ? text : text[0].toLowerCase() + text.slice(1);
