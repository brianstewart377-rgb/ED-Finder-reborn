/**
 * The Map's Colonies view: where the member can claim next, and from where. Which
 * systems have which sign, the key beside the map, the list "Claim next", and what a
 * system's card says of it.
 *
 * Nothing here decides who may claim, what can be claimed, when a first port is due or
 * which systems come into question: that is ../claims (can-claim.ts, who-may-claim.ts,
 * next-colony.ts) and ../build/first-port.ts, as on every other page, and this puts it
 * in places. What asks the site is ./my-claiming.svelte.ts.
 *
 * How the chain grew is worked out from the dates of the claims: each system is joined to
 * the nearest of theirs that was there before it. Where a claim was bought is kept nowhere,
 * so it is a guess, and the page says so.
 */
import type {
  HaulClaim,
  HaulCommander,
  HaulSite,
  HaulSitesAnswer,
} from '$lib/api/client';
import { byWhen, timeLeft, type Clock } from '$lib/features/build/first-port';
import {
  CLAIM_REACH_LY,
  dayOf,
  lightYearsAway,
  sellerWords,
  type ClaimLine,
} from '$lib/features/claims/can-claim';
import type { Candidate } from '$lib/features/claims/next-colony';
import type { MayClaim } from '$lib/features/claims/who-may-claim';
import { percentDone, tonnes } from '$lib/features/haul/haul';
import { aimAtAll, fitting, roundIt } from '$lib/galaxy-map/flight-log';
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
  Reach,
} from '$lib/galaxy-map/marks/draw';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import { colonyNote, type Colony } from '$lib/galaxy-map/my-systems';
import { apart, type Place } from '$lib/spatial/apart';
import { counted, figure } from '$lib/words/figures';
import type { CardLine } from './card-lines';
import type { KeyRow, Listed } from './exobiology-view';

/** The camera's keys: the first look, and all there is. */
export const COLONIES_AIM = 'view colonies';
export const COLONIES_WHOLE_AIM = 'view colonies all';
/** So many are under "Claim next". */
const NEXT = 5;
/** Systems of theirs no further apart than two claims are one chain, and what is no
 * further from it than that belongs in the first look. */
const ONE_CHAIN_LY = 2 * CLAIM_REACH_LY;
/** For so long a finished port that is not on the nightly list may only be too new. */
const TOO_NEW_DAYS = 7;
/** Seen selling claims longer ago than this, the day is said beside the station: the
 * site's own claim rule counts a station as lately seen for as long (claim_rule.py). */
const LATELY_DAYS = 30;
const DAY_MS = 86_400_000;

export const COLONIES_ROWS = [
  'colony',
  'building',
  'reach',
  'flag',
  'result',
  'result-not-yet',
  'chain',
] as const;
export type ColoniesRowId = (typeof COLONIES_ROWS)[number];

/** A system they planned in or saved, with its place where that is known. */
export type Wanted = Candidate & Readonly<{ place: MapSystem | null }>;

export type ColoniesGiven = Readonly<{
  me: MapSystem | null;
  /** All that the first look goes by is there, or is not to be had. */
  settled: boolean;
  /** Theirs, of the commander that is picked; null until they are read. */
  colonies: readonly Colony[] | null;
  /** Null until they are read, or where they could not be. */
  sites: HaulSitesAnswer | null;
  /** Of the claims whose first port is due (`clocksOf`), the soonest first. */
  clocks: readonly Readonly<{ claim: HaulClaim; clock: Clock }>[];
  /** Planned first, then saved (`candidates`). */
  wanted: readonly Wanted[];
  /** Find's last page, in its order, and how many pages' rows come before it. */
  results: readonly MapSystem[];
  before: number;
  /** Whether each can be claimed by one of theirs; null on its way. */
  line: (id64: string) => ClaimLine | null;
  /** The same of the system alone, whoever asks. */
  ofIt: (id64: string) => ClaimLine | null;
  /** Null: not known yet. */
  may: MayClaim | null;
  commanders: readonly HaulCommander[];
  now: number;
  off: ReadonlySet<ColoniesRowId>;
  picked: string | null;
  /** A map taller than wide, with little room. */
  phone: boolean;
}>;

export type ColoniesView = Readonly<{
  /** How many can be claimed today; null on its way. */
  today: number | null;
  /** "17 days", to the end of the claim that runs out first; null with none due. */
  due: string | null;
  rows: readonly KeyRow<ColoniesRowId>[];
  next: readonly Listed[];
  /** Why none of theirs may claim now, a sentence for each first port. */
  waits: readonly string[];
  all: readonly Readonly<{
    id: ColoniesRowId;
    name: string;
    systems: Listed[];
  }>[];
  marks: Marks;
  drawing: MapDrawing;
  aim: MapAim | null;
  /** All there is, where the first look has less. */
  whole: MapAim | null;
  /** What the card of a system has of it. */
  lines: ReadonlyMap<string, readonly CardLine[]>;
  /** What is to be done in it, for EDMC. */
  todo: ReadonlyMap<string, string>;
}>;

const at = ({ x, y, z }: Place) => [x, y, z] as const;
const leaves = (...parts: (string | false | null)[]): string | null =>
  parts.filter(Boolean).join(' ') || null;
/** So many of them are named: their names are nowhere else on the page. */
const NAMED = 5;
function unplaced(
  these: readonly { name: string; place: unknown }[],
): string | null {
  const names = these.filter(({ place }) => !place).map(({ name }) => name);
  const [one, more] = [names.length === 1, names.length - NAMED];
  return names.length
    ? `${counted(names.length, 'system')} ${one ? 'is' : 'are'} not on the map, nobody knows where ${one ? 'it is' : 'they are'}: ${names.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${figure(more)} more` : ''}.`
    : null;
}

/** Who of theirs may claim now, for the top of the page. */
export function whoMayClaim(
  may: MayClaim | null,
  commanders: readonly HaulCommander[],
): string | null {
  if (!may) return null;
  if (may.who === null) return may.waits[0]?.replace(/\.$/u, '') ?? null;
  if (may.who !== 'all' && commanders.length > 1)
    return `${may.who.commander_name} can claim now`;
  if (commanders.length < 2) return 'You can claim now';
  return commanders.length === 2
    ? 'Both your commanders can claim now'
    : 'All your commanders can claim now';
}

type FirstPort = Readonly<{
  /** Null where its day is long past and nobody has seen it finished. */
  clock: Clock | null;
  /** The newest list the game wrote of it; none while they have not docked there. */
  site: HaulSite | null;
}>;

/** Each system that has a first port to finish. The site's readings are the newest
 * first, and no other site can be placed before the first port stands. */
function firstPorts(
  sites: HaulSitesAnswer | null,
  clocks: ColoniesGiven['clocks'],
): ReadonlyMap<string, FirstPort> {
  return new Map(
    (sites?.claims ?? [])
      .filter(
        (one) => one.first_port === 'waiting' || one.first_port === 'building',
      )
      .map((one) => [
        one.system_id64,
        {
          clock:
            clocks.find(({ claim }) => claim.system_id64 === one.system_id64)
              ?.clock ?? null,
          site:
            (one.first_port === 'building' &&
              sites!.sites.find(
                (site) =>
                  site.system_id64 === one.system_id64 &&
                  site.state === 'building',
              )) ||
            null,
        },
      ]),
  );
}

const portWords = ({ clock, site }: FirstPort): string => {
  if (!clock || clock.daysLeft < 0) return 'First port not seen finished';
  return [
    site
      ? `First port ${percentDone(site.progress)}%`
      : 'First port not seen yet',
    timeLeft(clock) === 'today' ? 'due today' : timeLeft(clock),
  ].join(' · ');
};

/** From where each system was probably claimed: the nearest of theirs that was there
 * before it, no further off than a claim reaches. None for the first of a chain. */
export function grownFrom(
  colonies: readonly Colony[],
): ReadonlyMap<string, { from: Colony; ly: number }> {
  const inTime = colonies
    .filter((one) => one.place && one.claimedAt)
    .toSorted(
      (one, two) => Date.parse(one.claimedAt!) - Date.parse(two.claimedAt!),
    );
  return new Map(
    inTime.flatMap((one, n) => {
      const nearest = inTime
        .slice(0, n)
        .map((from) => ({ from, ly: apart(from.place!, one.place!) }))
        .filter(({ ly }) => ly <= CLAIM_REACH_LY)
        .toSorted((a, b) => a.ly - b.ly)[0];
      return nearest ? [[one.id64, nearest] as const] : [];
    }),
  );
}

export function coloniesView(given: ColoniesGiven): ColoniesView {
  const { off, phone, picked, line, ofIt, results, sites, may } = given;
  const own = given.colonies ?? [];
  const ownPlaced = own.flatMap((one) =>
    one.place ? [{ ...one, place: one.place }] : [],
  );
  const theirs = new Set(own.map(({ id64 }) => id64));
  const ports = firstPorts(sites, given.clocks);
  const claimable = (id64: string) => line(id64)?.tone === 'yes';
  /** A claim on it can be bought now, if one of theirs may. */
  const inReach = (id64: string) => ofIt(id64)?.tone === 'yes';

  // -- where a claim could go --------------------------------------------------
  type Free = Readonly<{
    system: MapSystem;
    /** What it is to them. */
    words: string;
    rank: number;
    number?: number;
  }>;
  const flags = given.wanted.flatMap((one, n): Free[] =>
    one.place && !theirs.has(one.id64)
      ? [
          {
            system: one.place,
            words: one.planned
              ? `${counted(one.planned, 'build')} planned`
              : 'saved',
            rank: n / 1000,
          },
        ]
      : [],
  );
  const flagged = new Set(given.wanted.map(({ id64 }) => id64 as string));
  const found = results.flatMap((system, n): Free[] =>
    theirs.has(system.id64) || flagged.has(system.id64)
      ? []
      : [
          {
            system,
            words: '',
            number: given.before + n + 1,
            rank: n / 1000,
          },
        ],
  );
  const all = [...flags, ...found];
  const signOf = (one: Free): SignId => {
    const kind = one.number === undefined ? 'flag' : 'result';
    return claimable(one.system.id64) ? kind : `${kind}-not-yet`;
  };
  /** On a phone the ones that cannot be claimed have a switch of their own. */
  const isOff = (one: Free): boolean =>
    off.has(one.number === undefined ? 'flag' : 'result') ||
    (phone &&
      one.number !== undefined &&
      !claimable(one.system.id64) &&
      off.has('result-not-yet'));
  const why = (id64: string): string => {
    const said = line(id64);
    return !said || said.tone === 'yes' ? '' : said.words;
  };

  // -- the signs ---------------------------------------------------------------
  const houses = ownPlaced.map((one, n): Mark => {
    const port = ports.get(one.id64);
    return {
      id64: one.id64,
      at: at(one.place),
      sign: port ? 'building' : 'colony',
      share: port?.site?.progress ?? 0,
      name: one.name,
      more: port
        ? portWords(port)
        : one.building
          ? `${figure(one.building)} being built · ${tonnes(one.left)}`
          : '',
      rank: (port ? 1 : 3) + n / 1000,
      named: true,
    };
  });
  const free = all
    .filter((one) => !isOff(one))
    .map((one): Mark => {
      const now = claimable(one.system.id64);
      return {
        id64: one.system.id64,
        at: at(one.system),
        sign: signOf(one),
        number: one.number,
        name: one.system.name,
        more: [one.words, why(one.system.id64)].filter(Boolean).join(' · '),
        rank:
          (one.number === undefined ? (now ? 2 : 5) : now ? 4 : 6) + one.rank,
        named: now,
      };
    });

  // -- from where --------------------------------------------------------------
  const recently = (id64: string): boolean =>
    (sites?.sites ?? []).some(
      (site) =>
        site.system_id64 === id64 &&
        site.state === 'complete' &&
        site.becomes_port !== false &&
        site.finished_at != null &&
        given.now - Date.parse(site.finished_at) < TOO_NEW_DAYS * DAY_MS,
    );
  /** What sells today, and what will once its port stands or the list has it. */
  const ground = ownPlaced.flatMap((one): Reach[] => {
    const port = ports.get(one.id64);
    const soon = port
      ? port.clock !== null && port.clock.daysLeft >= 0
      : recently(one.id64);
    return one.sellsClaims || soon
      ? [
          {
            at: at(one.place),
            radius: CLAIM_REACH_LY,
            soon: !one.sellsClaims,
          },
        ]
      : [];
  });
  const notKnown =
    own.length > 0 && own.every(({ sellsClaims }) => sellsClaims == null);
  const noSeller = own.filter(
    (one) =>
      one.sellsClaims === false && !ports.has(one.id64) && !recently(one.id64),
  ).length;

  const grown = grownFrom(own);
  const inTime = [...grown.keys()];
  const chain: Path | null = grown.size
    ? {
        points: inTime.flatMap((id64, n) => {
          const age = 1 - (n + 1) / inTime.length;
          return [
            { at: at(grown.get(id64)!.from.place!), age, joined: false },
            {
              at: at(ownPlaced.find((one) => one.id64 === id64)!.place),
              age,
              joined: true,
            },
          ];
        }),
        from: null,
      }
    : null;
  const pickedFree = all.find(({ system }) => system.id64 === picked);
  const pickedSeller =
    pickedFree && inReach(pickedFree.system.id64)
      ? (ofIt(pickedFree.system.id64)?.seller ?? null)
      : null;
  const lines: Line[] =
    pickedFree && pickedSeller?.place
      ? [
          {
            from: at(pickedSeller.place),
            to: at(pickedFree.system),
            tone: '--mark-claim',
            words: lightYearsAway(pickedSeller.distance_ly),
          },
        ]
      : [];

  // -- claim next --------------------------------------------------------------
  /** Where nobody of theirs may claim now, the ones to go to after that. */
  const ready = all.filter(({ system }) => inReach(system.id64));
  const old = (iso: string | null | undefined): boolean =>
    !iso || given.now - Date.parse(iso) > LATELY_DAYS * DAY_MS;
  const fromWhere = (id64: string): string => {
    const seller = ofIt(id64)?.seller;
    if (!seller) return '';
    const seen = dayOf(seller.seen_at, given.now);
    return `from ${seller.station_name}${
      old(seller.seen_at)
        ? seen
          ? `, last seen selling on ${seen}`
          : ', not known when it last sold one'
        : ''
    }`;
  };
  const rowOf = (one: Free): Listed => {
    const { id64, name } = one.system;
    const seller = inReach(id64) ? ofIt(id64)?.seller : null;
    return {
      id64,
      name,
      sign: signOf(one),
      number: one.number,
      words: seller
        ? fromWhere(id64)
        : [one.words, why(id64)].filter(Boolean).join(' · '),
      pay: seller ? lightYearsAway(seller.distance_ly) : '',
    };
  };

  // -- the cards ---------------------------------------------------------------
  const cards = new Map<string, CardLine[]>();
  const todo = new Map<string, string>();
  /** Of the flags and results: what only a port in this system would open. */
  const opened = (place: Place): number =>
    all.filter(
      ({ system }) =>
        ofIt(system.id64)?.onTheWay !== undefined &&
        apart(system, place) <= CLAIM_REACH_LY,
    ).length;
  for (const one of ownPlaced) {
    const port = ports.get(one.id64);
    const from = grown.get(one.id64);
    const [whose, ...rest] = [one.whose, colonyNote({ ...one, whose: null })];
    const soon =
      port?.clock && port.clock.daysLeft >= 0 ? opened(one.place) : 0;
    cards.set(one.id64, [
      ...(port
        ? [
            {
              sign: 'building' as const,
              share: port.site?.progress ?? 0,
              title: port.site?.site_name ?? 'The first port',
              planet: null,
              says: [
                ...(port.clock && port.clock.daysLeft >= 0
                  ? [`Due by ${byWhen(port.clock)}: ${timeLeft(port.clock)}`]
                  : [
                      'Not seen finished. Dock there once, or look in the game',
                    ]),
                ...(port.site ? [`${tonnes(port.site.left_t)} to go`] : []),
                ...(soon
                  ? [
                      `Once it stands, ${figure(soon)} more of these can be claimed`,
                    ]
                  : []),
              ],
              ...(port.site
                ? { pay: `${percentDone(port.site.progress)}%` }
                : {}),
            },
          ]
        : []),
      {
        sign: 'colony',
        title: whose ?? 'Your system',
        planet: null,
        says: [
          ...rest.filter(Boolean),
          ...(port || one.sellsClaims == null
            ? []
            : [
                one.sellsClaims
                  ? 'A station here sells claims'
                  : 'No station here is known to sell claims',
              ]),
          ...(from
            ? [
                `Probably claimed from ${from.from.name}, ${lightYearsAway(from.ly)}: a guess from the dates`,
              ]
            : []),
        ],
      },
    ]);
  }
  for (const one of all) {
    const { id64 } = one.system;
    const said = ofIt(id64);
    const seller = said?.seller;
    cards.set(id64, [
      {
        sign: signOf(one),
        number: one.number,
        title:
          one.number === undefined
            ? one.words === 'saved'
              ? 'You saved it'
              : `Your plan: ${one.words.replace(/ planned$/u, '')}`
            : 'In your last search in Find',
        planet: null,
        says: [],
      },
      ...(seller
        ? [
            {
              sign: 'sell' as const,
              title: seller.station_name,
              planet: null,
              says: [
                `in ${seller.system_name ?? `System ${seller.system_id64}`}: ${
                  said.tone === 'yes'
                    ? 'buy the claim here'
                    : // The line over it says what stands in the way.
                      said.inReach
                      ? 'it sells claims, and this is in its reach'
                      : 'the nearest that sells claims'
                }`,
                sellerWords(seller, given.now).seen,
              ],
              pay: lightYearsAway(seller.distance_ly),
            },
          ]
        : []),
    ]);
  }

  // -- the first look ----------------------------------------------------------
  const newest = ownPlaced.reduce<(typeof ownPlaced)[number] | null>(
    (last, one) =>
      last && (one.claimedAt ?? '') <= (last.claimedAt ?? '') ? last : one,
    null,
  );
  const together: MapSystem[] = newest ? [newest.place] : [];
  for (const one of together)
    for (const { place } of ownPlaced)
      if (!together.includes(place) && apart(one, place) <= ONE_CHAIN_LY)
        together.push(place);
  const round = all
    .map(({ system }) => system)
    .filter((system) =>
      together.some((one) => apart(one, system) <= ONE_CHAIN_LY),
    );
  const everything = [
    ...ownPlaced.map(({ place }) => place),
    ...all.map(({ system }) => system),
  ];
  const first = together.length ? [...together, ...round] : everything;
  const room = phone ? 1.3 : 0.72;
  const look = first.length ? first : given.me ? [given.me] : [];
  const sold = new Set(ground.map(({ at: [x, y, z] }) => `${x} ${y} ${z}`));
  /** With the ground round what is looked at, as far as it goes. */
  const withGround = (systems: readonly MapSystem[]) =>
    systems.flatMap((one) =>
      sold.has(`${one.x} ${one.y} ${one.z}`)
        ? [
            one,
            { ...one, x: one.x - CLAIM_REACH_LY },
            { ...one, x: one.x + CLAIM_REACH_LY },
          ]
        : [one],
    );
  /** All of these in the picture, each with the whole of the ground round it. */
  const lookAtAll = (key: string, systems: readonly MapSystem[]) =>
    fitting(
      aimAtAll(key, withGround(systems), room),
      systems.flatMap((one) =>
        sold.has(`${one.x} ${one.y} ${one.z}`)
          ? [one, ...roundIt(one, CLAIM_REACH_LY)]
          : [one],
      ),
    );

  const stars: MapSystem[] = [
    ...(given.me ? [given.me] : []),
    ...everything.filter(({ id64 }) => id64 !== given.me?.id64),
  ];

  // -- the key -----------------------------------------------------------------
  const count = (list: readonly unknown[]): string =>
    list.length ? figure(list.length) : 'none';
  const row = (
    id: ColoniesRowId,
    name: string,
    about: string,
    many: string | null,
    note: string | null = null,
    share?: number,
  ): KeyRow<ColoniesRowId> => ({ id, name, about, count: many, note, share });
  const read = given.colonies !== null;
  const of = (these: readonly Free[], tones: readonly string[]): number =>
    these.filter(({ system }) => tones.includes(line(system.id64)?.tone ?? ''))
      .length;
  /** Said of each kind: what is taken by now, and of what nobody can tell. */
  const standing = (these: readonly Free[]): string | null => {
    const [taken, unknown] = [
      of(these, ['no', 'news']),
      of(these, ['not-known']),
    ];
    return leaves(
      taken > 0 &&
        `${figure(taken)} of them ${taken === 1 ? 'is' : 'are'} taken by now.`,
      unknown > 0 &&
        `Of ${figure(unknown)} of them it is not known whether ${unknown === 1 ? 'it' : 'they'} can be claimed. Press one to see why.`,
    );
  };
  const notYet = found.filter(({ system }) => !claimable(system.id64));
  const inPorts = ownPlaced.filter(({ id64 }) => ports.has(id64));
  const housed = ownPlaced.filter(({ id64 }) => !ports.has(id64));
  const firstDue = given.clocks.find(
    ({ claim, clock }) => clock.daysLeft >= 0 && theirs.has(claim.system_id64),
  );
  const states = all.map(({ system }) => line(system.id64));

  return {
    today: states.some((one) => one === null)
      ? null
      : states.filter((one) => one?.tone === 'yes').length,
    due: firstDue
      ? firstDue.clock.daysLeft === 0
        ? 'today'
        : counted(firstDue.clock.daysLeft, 'day')
      : null,
    rows: [
      row(
        'colony',
        'Your systems',
        'You claimed them, and the first port stands.',
        read ? count(housed) : null,
        unplaced(own.filter(({ id64 }) => !ports.has(id64))),
      ),
      row(
        'building',
        'First port being built',
        'The house fills as the port is built, by the newest list the game wrote when you docked there. The days are to the end of the claim.',
        read && sites ? count(inPorts) : null,
        unplaced(own.filter(({ id64 }) => ports.has(id64))),
        inPorts.length
          ? (ports.get(inPorts[0].id64)?.site?.progress ?? 0)
          : 0.5,
      ),
      row(
        'reach',
        'How far a claim reaches',
        `All round each of your systems that sells claims, above and below it too. What lies outside is out of reach. What lies inside can still be too near or too far from you on the map: there the filled or hollow sign has the last word. Dashed: once the port you are building stands, or a port of the last ${TOO_NEW_DAYS} days that is not on the nightly list yet.`,
        `${CLAIM_REACH_LY} ly`,
        leaves(
          notKnown &&
            'Which of your systems sell claims is not known yet: the nightly work writes it down.',
          !notKnown &&
            noSeller > 0 &&
            `${counted(noSeller, 'system')} of yours ${noSeller === 1 ? 'has' : 'have'} no station that is known to sell claims.`,
        ),
      ),
      row(
        'flag',
        'Planned or saved',
        'The systems you planned in or saved, and have not claimed.',
        given.settled ? count(flags) : null,
        leaves(standing(flags), unplaced(given.wanted)),
      ),
      row(
        'result',
        'Your last search in Find',
        'The page of results you last had on screen in this tab, with its numbers.',
        count(found),
        standing(found),
      ),
      ...(phone && notYet.length
        ? [
            row(
              'result-not-yet',
              'Of these, not to claim yet',
              'The results that cannot be claimed today.',
              count(notYet),
            ),
          ]
        : []),
      row(
        'chain',
        'How the chain grew',
        'Each system is joined to the nearest of yours that was there before it. The newest part is bright. Where you bought each claim is not kept, so a line can be wrong.',
        '',
        grown.size ? 'A guess from the dates of your claims.' : null,
      ),
    ],
    next: ready.slice(0, NEXT).map(rowOf),
    waits: may && may.who === null ? may.waits : [],
    all: (
      [
        [
          'colony',
          'Your systems',
          ownPlaced.map((one): Listed => {
            const port = ports.get(one.id64);
            return {
              id64: one.id64,
              name: one.name,
              sign: port ? 'building' : 'colony',
              share: port?.site?.progress ?? 0,
              words: [port && portWords(port), colonyNote(one)]
                .filter(Boolean)
                .join(' · '),
              pay: '',
            };
          }),
        ],
        ['flag', 'Planned or saved', flags.map(rowOf)],
        ['result', 'Your last search in Find', found.map(rowOf)],
      ] as const
    ).flatMap(([id, name, systems]) =>
      systems.length ? [{ id, name, systems: [...systems] }] : [],
    ),
    marks: {
      marks: [
        ...houses.filter(
          ({ sign }) => !off.has(sign === 'building' ? 'building' : 'colony'),
        ),
        ...free,
      ],
      rings: [],
      path: off.has('chain') ? null : chain,
      lines,
      reaches: off.has('reach') ? [] : ground,
      pointers: [],
      plane: null,
    },
    drawing: {
      groups: starGroups(stars).map((group) =>
        group.name === starGroup(null).name
          ? { ...group, color: [178, 186, 198] }
          : group,
      ),
      systems: stars.map((system) => ({
        system,
        groups: [starGroup(system.star).name],
      })),
    },
    aim: given.settled ? lookAtAll(COLONIES_AIM, look) : null,
    whole:
      given.settled && first.length < everything.length
        ? lookAtAll(COLONIES_WHOLE_AIM, everything)
        : null,
    lines: cards,
    todo,
  };
}
