import type { EconomyCardPick, SystemEconomies } from '$lib/api/client';
import {
  snapshotDistanceReference,
  type CompareEntry,
} from '$lib/persistence/storage';
import { securityInGame } from '$lib/domain/game-words';
import {
  allCounted,
  type CountedSlots,
} from '$lib/features/plan/counted-slots';
import { figure, peopleWords } from '$lib/words/figures';
import {
  asTheGameShows,
  economyPercent,
} from '$lib/features/plan/economy-presentation';
import { shortBodyName } from '$lib/features/plan/locations';
import { apart, type Place } from '$lib/spatial/apart';
import { dayOf, lightYearsAway } from '$lib/features/claims/can-claim';
import { opensWords } from '$lib/features/opens/opens';
import { ECONOMY_NAMES } from './economy-state';
import { economyLabel, upToWords } from './economy-words';
import {
  ANY_ECONOMY,
  needsItsCard,
  picksFor,
  type LookedFor,
} from './looked-for';
import { starClassLabel } from './star-label';

export const COMPARE_MAX = 6;
const UNKNOWN = 'Unknown';

export interface CompareCell {
  display: string;
  csvValue: string | number;
  best: boolean;
  /** How far in the body is, where that is what the row says. */
  arrivalLs?: number;
}

export interface CompareMetricRow {
  label: string;
  cells: CompareCell[];
  /** One of the seven economies, where another one is asked for, or none: it is
   * there to look up and not to choose by. */
  aside?: true;
  /** Shown also where it is the same for all: what is asked for, and where. */
  stays?: true;
  /** As it was when the system was put in here, and not read afresh. */
  asSaved?: true;
  /** Only in the file: when a system was put in here decides nothing. */
  fileOnly?: true;
}

/**
 * One compared system's economies, as Find's facts give them now
 * (GET /api/find/economy/system/{id64}): asked afresh, never saved.
 */
export type CompareEconomies =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'available'; answer: SystemEconomies }>
  /** Find keeps no facts for it: beyond 500 ly of inhabited space. */
  | Readonly<{ state: 'unknown' }>
  /** They could not be read. */
  | Readonly<{ state: 'unavailable' }>;

export interface CompareMetricOptions {
  /** With Find by economy: each system's economies, by its id64. */
  economies?: Readonly<Record<string, CompareEconomies>>;
  /** Whether each can be claimed, in words, by its id64. */
  claims?: Readonly<Record<string, string>>;
  /** How many systems a claim on each opens; null where nothing can be said, and
   * nothing at all while it is on its way. Not there: it is not still to be
   * claimed. */
  opens?: Readonly<Record<string, number | null | undefined>>;
  /** The slots the member counted in each system, where they did. */
  counted?: Readonly<Record<string, CountedSlots | null>>;
  /** The economies looked for, one with its order or a pair: what is said of
   * them comes first, and is what Find says. With none, each system's own
   * strongest stands in their place. */
  looking?: LookedFor;
  /** Where the member is, or whose place stands for it: what a system's distance is
   * from where the searches they came from do not agree on a place. */
  from?: Readonly<{ from: string; place: Place }> | null;
  /** The member's own notes, by the system's id64. */
  notes?: Readonly<Record<string, string>>;
}

export const CLAIM_ROW = 'Can I claim it?';
export const OPENS_ROW = 'A claim opens';
export const SAVED_ROW = 'Saved on';
export const NOTE_ROW = 'Your note';
export const STRONGEST_ROW = 'Strongest economy';
const LOADING = 'Loading…';
/** Said once for a system, and not in each of its rows. */
const NO_FIGURES = 'We have no economy figures for this one';

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Whether their distances were measured from one and the same place. */
export function comparableDistance(entries: readonly CompareEntry[]): boolean {
  const references = entries.map(snapshotDistanceReference);
  const first = references[0];
  return Boolean(
    first &&
    references.every(
      (reference) =>
        reference?.kind === first.kind && reference.id64 === first.id64,
    ),
  );
}

export function distanceReferenceLabel(entry: CompareEntry): string | null {
  const reference = snapshotDistanceReference(entry);
  if (!reference) return null;
  return `Distance from ${reference.kind === 'sol' ? 'Sol' : (text(reference.name) ?? reference.id64)}`;
}

/** A reference proves a measurement, including zero; no reference is unknown. */
export function snapshotDistance(entry: CompareEntry): number | null {
  return snapshotDistanceReference(entry) ? finite(entry.distance) : null;
}

export function snapshotCapturedAt(entry: CompareEntry): string | null {
  const value =
    entry.captured_at === undefined ? entry.pinned_at : entry.captured_at;
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}

export function formatCaptureTime(value: unknown): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? `${new Date(value).toISOString().slice(0, 19).replace('T', ' ')} UTC`
    : UNKNOWN;
}

function population(entry: CompareEntry): string {
  const value = finite(entry.population);
  if (value === null || value < 0) return 'Unknown';
  if (value === 0) {
    return entry.is_colonised === true || entry.is_being_colonised === true
      ? 'Population unknown'
      : 'Uninhabited';
  }
  return peopleWords(value);
}

function status(entry: CompareEntry): string {
  const inhabitants = finite(entry.population);
  if (entry.is_colonised === true || (inhabitants !== null && inhabitants > 0))
    return 'Colonised';
  if (entry.is_being_colonised === true) return 'Colonising';
  if (entry.is_colonised === false || inhabitants === 0) return 'Available';
  return 'Unknown';
}

const stays = (row: CompareMetricRow): CompareMetricRow => ({
  ...row,
  stays: true,
});

/** Every row there is, what is chosen by first. The file has them all; the page
 * sets them out with `setOut`. */
export function buildCompareRows(
  entries: readonly CompareEntry[],
  options?: CompareMetricOptions,
): CompareMetricRow[] {
  const plain = (
    label: string,
    render: (entry: CompareEntry) => string,
  ): CompareMetricRow => ({
    label,
    cells: entries.map((entry) => {
      const display = render(entry);
      return { display, csvValue: display, best: false };
    }),
  });
  const numeric = (
    label: string,
    extract: (entry: CompareEntry) => unknown,
    render: (value: number | null, entry: CompareEntry) => string = (value) =>
      value === null ? UNKNOWN : figure(value),
    better: 'most' | 'least' | 'neither' = 'most',
    inTheFile: (value: number) => string | number = (value) => value,
  ): CompareMetricRow => {
    const values = entries.map((entry) => finite(extract(entry)));
    const known = values.filter((value): value is number => value !== null);
    const top =
      better === 'neither'
        ? null
        : better === 'most'
          ? Math.max(...known)
          : Math.min(...known);
    // One measured value cannot establish a winner against unknowns, and where
    // most of them come to the same there is none to point at.
    const inFront = known.filter((value) => value === top).length;
    const marked = known.length >= 2 && inFront * 2 <= known.length;
    return {
      label,
      cells: values.map((value, index) => ({
        display: render(value, entries[index]),
        csvValue: value === null ? UNKNOWN : inTheFile(value),
        best: marked && value !== null && value === top,
      })),
    };
  };
  const notes = options?.notes ?? {};
  return [
    // Where each can be bought differs, and is a press on the row itself.
    stays(
      plain(CLAIM_ROW, (entry) => options?.claims?.[entry.id64] ?? UNKNOWN),
    ),
    ...opensRow(entries, options?.opens ?? {}, plain),
    ...economyRows(entries, options ?? {}, plain, numeric),
    ...(entries.some((entry) => notes[entry.id64])
      ? [stays(plain(NOTE_ROW, (entry) => notes[entry.id64] ?? ''))]
      : []),
    ...(entries.some((entry) => 'distance_captured_at' in entry)
      ? [
          {
            ...plain('Distance measured on', (entry) =>
              formatCaptureTime(
                'distance_captured_at' in entry
                  ? entry.distance_captured_at
                  : snapshotCapturedAt(entry),
              ),
            ),
            fileOnly: true as const,
          },
        ]
      : []),
    {
      ...plain(SAVED_ROW, (entry) =>
        formatCaptureTime(snapshotCapturedAt(entry)),
      ),
      fileOnly: true as const,
    },
  ];
}

/** What a claim on each opens, where one is still to be made on any of them. More is
 * not called better: that is for the member to say. */
function opensRow(
  entries: readonly CompareEntry[],
  opens: NonNullable<CompareMetricOptions['opens']>,
  plain: PlainRow,
): CompareMetricRow[] {
  if (!entries.some(({ id64 }) => id64 in opens)) return [];
  const row = plain(OPENS_ROW, ({ id64 }) => {
    if (!(id64 in opens)) return '';
    const systems = opens[id64];
    if (systems === undefined) return LOADING;
    return systems === null ? UNKNOWN : opensWords({ systems }, true);
  });
  // As many each, but not the same ones: each has its own behind it.
  return [Object.values(opens).some(Boolean) ? stays(row) : row];
}

export interface ComparisonSetOut {
  /** What differs, in the order it is chosen by. */
  readonly rows: readonly CompareMetricRow[];
  /** The economies nobody asked for, where they differ. */
  readonly aside: readonly CompareMetricRow[];
  /** What every one of them has alike: said once, in a line. */
  readonly alike: readonly { label: string; words: string }[];
  /** Some of it is as it was when a system was put in. */
  readonly asSaved: boolean;
}

/** The day the first of them was put in, where that is not today: what was saved
 * with it may have changed since. */
export function savedSince(
  entries: readonly CompareEntry[],
  nowMs: number,
): string | null {
  const [first] = entries
    .map(snapshotCapturedAt)
    .filter((at) => at !== null)
    .toSorted();
  return first && nowMs - Date.parse(first) > 86_400_000
    ? dayOf(first, nowMs)
    : null;
}

/** What helps to choose, and what does not: a row that says the same of every
 * system goes out of the way. */
export function setOut(rows: readonly CompareMetricRow[]): ComparisonSetOut {
  const shown = rows.filter((row) => !row.fileOnly);
  // An economy is the same by how far it goes, each at a body of its own; the
  // rest where it reads the same: "4" and "4, you counted" do not.
  const same = ({ stays, aside, cells }: CompareMetricRow): boolean =>
    !stays &&
    cells.length > 1 &&
    cells.every(
      ({ csvValue, display }) =>
        display !== LOADING &&
        (aside && csvValue !== UNKNOWN
          ? csvValue === cells[0].csvValue
          : display === cells[0].display),
    );
  const differ = shown.filter((row) => !same(row));
  return {
    rows: differ.filter((row) => !row.aside),
    aside: differ.filter((row) => row.aside),
    alike: shown
      .filter(same)
      .filter(({ cells }) => cells[0].display !== UNKNOWN)
      .map(({ label, cells: [first, ...others] }) => ({
        label,
        words: others.every(({ display }) => display === first.display)
          ? first.display
          : String(first.csvValue),
      })),
    asSaved: shown.some((row) => row.asSaved),
  };
}

type PlainRow = (
  label: string,
  render: (entry: CompareEntry) => string,
) => CompareMetricRow;
type NumericRow = (
  label: string,
  extract: (entry: CompareEntry) => unknown,
  render?: (value: number | null, entry: CompareEntry) => string,
  better?: 'most' | 'least' | 'neither',
  inTheFile?: (value: number) => string | number,
) => CompareMetricRow;

/** What was saved with each system beside its economies. Signals and worlds to
 * terraform help one economy and spoil another, so none is called the best. */
function factRows(
  plain: PlainRow,
  count: (
    label: string,
    key: string,
    better?: 'most' | 'neither',
  ) => CompareMetricRow,
): CompareMetricRow[] {
  return [
    count('Earth-like worlds', 'elw_count'),
    count('Water worlds', 'ww_count'),
    count('Ammonia worlds', 'ammonia_count'),
    count('Terraformable', 'terraformable_count', 'neither'),
    count('Bio signals', 'bio_signal_total', 'neither'),
    count('Geo signals', 'geo_signal_total', 'neither'),
    plain('Main star', (entry) => {
      const star = text(entry.main_star_subtype) ?? text(entry.main_star_type);
      return star ? starClassLabel(star) : UNKNOWN;
    }),
    plain('Population', population),
    plain('Status', status),
    plain('Security', (entry) => {
      const level = text(entry.security);
      return level === null
        ? UNKNOWN
        : securityInGame(level, (finite(entry.population) ?? 0) > 0);
    }),
    plain('Allegiance', (entry) => text(entry.allegiance) ?? UNKNOWN),
  ];
}

/** "body 2", "the star": a body of the system, whose name stands above. */
function bodyWords(body: EconomyCardPick['body'], entry: CompareEntry): string {
  if (body.name === entry.name) return 'the star';
  const own = shortBodyName(body.name, entry.name);
  return own === body.name ? own : `body ${own}`;
}

/**
 * The economies looked for first: how far each can be built up and where, how
 * far in that is, the room there, and what else a port there would have (once
 * for a pair, which shares the slots of one body). Then
 * the way there, the room in the whole system, what was saved with it, and the
 * other economies. A row with nothing known for any system is left out.
 */
function economyRows(
  entries: readonly CompareEntry[],
  options: CompareMetricOptions,
  plain: PlainRow,
  numeric: NumericRow,
): CompareMetricRow[] {
  const {
    economies = {},
    counted = {},
    looking = ANY_ECONOMY,
    from = null,
  } = options;
  const asked = looking.economies;
  const pair = asked.length > 1;
  const isAsked = (economy: string) => asked.some((one) => one === economy);
  const of = (entry: CompareEntry): CompareEconomies =>
    economies[entry.id64] ?? { state: 'loading' };
  const answer = (entry: CompareEntry) => {
    const known = of(entry);
    return known.state === 'available' ? known.answer : null;
  };
  const missing = (entry: CompareEntry): string => {
    const known = of(entry);
    return known.state === 'loading'
      ? LOADING
      : known.state === 'unknown'
        ? NO_FIGURES
        : UNKNOWN;
  };
  /** Of one of the seven economies, by itself; or, with none, what is looked
   * for, and else what the system is strongest in. */
  const pickOf = (entry: CompareEntry, economy: string | null) => {
    const known = answer(entry);
    if (!known) return null;
    return economy === null || isAsked(economy)
      ? (picksFor(known, looking)?.[0] ?? null)
      : (known.card.picks.find((pick) => pick.economies[0] === economy) ??
          null);
  };
  /** As the game shows it: of two that it stops at 999%, neither is ahead. */
  const upTo = (entry: CompareEntry, economy: string | null) => {
    const numbers = pickOf(entry, economy)?.numbers.find(
      (one) => economy === null || one.economy === economy,
    );
    return numbers && asTheGameShows(numbers.ground_part);
  };
  /** Where nothing suits what is looked for; or an answer without it, from a
   * site a moment older than this page, which has nothing to say of it. */
  const noBody = (entry: CompareEntry, economy: string | null): string => {
    const known = answer(entry);
    if (!known) return missing(entry);
    if (economy !== null && isAsked(economy))
      return !picksFor(known, looking)
        ? UNKNOWN
        : pair
          ? 'No body suits both'
          : 'No body suits it';
    return economy === null ? 'None' : 'No body suits it';
  };
  const room = (entry: CompareEntry) => answer(entry)?.card.room ?? null;
  const atLeast = (slots: number, atLimit: boolean | null | undefined) =>
    `${figure(slots)}${atLimit ? '+' : ''}`;
  /** The member's own count, once every body is counted; else beside what is
   * predicted, with how many bodies it is of. */
  const mine = (entry: CompareEntry, kind: 'ground' | 'orbital') => {
    const sum = counted[entry.id64]?.[kind];
    return sum && sum.bodies > 0
      ? {
          ...sum,
          all: allCounted(counted[entry.id64], room(entry))[kind],
        }
      : null;
  };
  const withMine = (
    entry: CompareEntry,
    kind: 'ground' | 'orbital',
    predicted: string,
  ): string => {
    const own = mine(entry, kind);
    if (!own) return predicted;
    return own.all
      ? `${own.slots}, you counted`
      : `${predicted}. You counted ${own.slots} at ${own.bodies} ${own.bodies === 1 ? 'body' : 'bodies'}`;
  };
  const economyRow = (
    economy: LookedFor['economies'][number],
  ): CompareMetricRow => {
    const byItsCard = needsItsCard(looking) && isAsked(economy);
    const row = numeric(
      byItsCard && !pair
        ? `${economyLabel(economy)}, cleanest market`
        : economyLabel(economy),
      (entry) => upTo(entry, economy),
      (value, entry) => {
        const pick = pickOf(entry, economy);
        return pick && value !== null
          ? `${upToWords(value)} at ${bodyWords(pick.body, entry)}`
          : noBody(entry, economy);
      },
      'most',
      upToWords,
    );
    if (!byItsCard) return row;
    // Find goes by something else before how far it goes: the fewest economies
    // in third place, and for Purest whether a port starts with it. The most is
    // not the best where another system is ahead by that.
    // A pair has a row for each of its two economies, and each row is marked by
    // itself: two systems can each have a "best", one in each row. That says
    // which goes further in which economy, not which of them Find lists first
    // (the one whose weaker economy goes further).
    const behind = entries.map((entry) => {
      const pick = pickOf(entry, economy);
      if (!pick) return Infinity;
      const brought = !pair && !pick.numbers[0].port_start;
      return pick.third_economies * 2 + (brought ? 1 : 0);
    });
    const ahead = Math.min(...behind);
    return {
      ...row,
      cells: row.cells.map((cell, at) => ({
        ...cell,
        best: cell.best && behind[at] === ahead,
      })),
    };
  };
  /** What a port at the body for what is looked for is like. */
  const there = (): CompareMetricRow[] => {
    const arrival = (entry: CompareEntry): number | null => {
      const body = pickOf(entry, null)?.body;
      return !body
        ? null
        : body.is_main_star
          ? 0
          : finite(body.distance_from_arrival_ls);
    };
    const nothing = (entry: CompareEntry) =>
      answer(entry) ? '' : missing(entry);
    const far = numeric(
      'From the main star',
      arrival,
      (value, entry) =>
        value === null ? nothing(entry) : `${figure(Math.round(value))} ls`,
      'least',
    );
    return [
      {
        ...far,
        cells: far.cells.map((cell, at) => {
          const ls = arrival(entries[at]);
          return ls === null ? cell : { ...cell, arrivalLs: ls };
        }),
      },
      numeric(
        'Ground slots there',
        (entry) =>
          counted[entry.id64]?.at(pickOf(entry, null)?.body.id ?? '').ground ??
          pickOf(entry, null)?.body.ground_slots,
        (value, entry) => {
          const body = pickOf(entry, null)?.body;
          if (!body || value === null) return nothing(entry);
          return counted[entry.id64]?.at(body.id).ground != null
            ? `${value}, you counted`
            : atLeast(value, body.ground_slots_at_limit);
        },
      ),
      plain('Also at that port', (entry) => {
        const pick = pickOf(entry, null);
        if (!pick) return nothing(entry);
        return (
          pick.also_at_that_port
            .map(
              (other) =>
                `${economyLabel(other.economy)} ${economyPercent(other.value)}`,
            )
            .join(', ') || 'Nothing: a clean market'
        );
      }),
    ];
  };
  const chosen: CompareMetricRow[] = asked.length
    ? [...asked.map((economy) => stays(economyRow(economy))), ...there()]
    : [
        stays(
          numeric(
            STRONGEST_ROW,
            (entry) => upTo(entry, null),
            (value, entry) => {
              const pick = pickOf(entry, null);
              return pick && value !== null
                ? `${economyLabel(pick.economies[0])} ${upToWords(value)} at ${bodyWords(pick.body, entry)}`
                : noBody(entry, null);
            },
            'most',
            upToWords,
          ),
        ),
        ...there(),
      ];
  const known = (row: CompareMetricRow) =>
    row.stays ||
    row.cells.some((cell) => cell.display !== UNKNOWN && cell.display !== '');
  const facts = factRows(plain, (label, key, better) =>
    numeric(
      label,
      (entry) => {
        const value = finite(entry[key]);
        return value !== null && value >= 0 ? value : null;
      },
      undefined,
      better,
    ),
  ).map((row) => ({ ...row, asSaved: true as const }));
  const rows = [
    ...chosen,
    ...distanceRow(entries, from, numeric),
    numeric(
      'Ground slots, whole system',
      (entry) => {
        const own = mine(entry, 'ground');
        return own?.all ? own.slots : room(entry)?.ground_slots;
      },
      (value, entry) =>
        withMine(
          entry,
          'ground',
          value === null
            ? missing(entry)
            : atLeast(value, room(entry)?.ground_slots_at_limit),
        ),
    ),
    plain('Orbital slots, whole system', (entry) => {
      const about = room(entry);
      return withMine(
        entry,
        'orbital',
        !about
          ? missing(entry)
          : about.orbital_slots
            ? `${about.orbital_slots.low} to ${about.orbital_slots.high}`
            : 'Very uncertain',
      );
    }),
    numeric(
      'Landable bodies',
      (entry) => room(entry)?.landable_bodies ?? entry.landable_count,
      (value, entry) => (value === null ? missing(entry) : figure(value)),
    ),
    plain('Bodies known', (entry) => {
      const about = room(entry);
      if (!about) return missing(entry);
      return about.bodies_total === null || about.bodies_total === undefined
        ? String(about.bodies_known)
        : `${about.bodies_known} of ${about.bodies_total}`;
    }),
    ...facts,
    ...ECONOMY_NAMES.filter((economy) => !asked.includes(economy)).map(
      (economy) => ({ ...economyRow(economy), aside: true as const }),
    ),
  ];
  const said = new Set<number>();
  return rows
    .map((row) => ({
      ...row,
      cells: row.cells.map((cell, at) => {
        if (cell.display !== NO_FIGURES || !said.has(at)) {
          if (cell.display === NO_FIGURES) said.add(at);
          return cell;
        }
        return { ...cell, display: '', csvValue: '' };
      }),
    }))
    .filter(known);
}

/** From where the searches were made, when that was one place for all of them;
 * else from where the member is. */
function distanceRow(
  entries: readonly CompareEntry[],
  from: CompareMetricOptions['from'],
  numeric: NumericRow,
): CompareMetricRow[] {
  const words = (value: number | null) =>
    value === null ? UNKNOWN : lightYearsAway(value);
  if (comparableDistance(entries))
    return [
      numeric(
        distanceReferenceLabel(entries[0])!,
        snapshotDistance,
        words,
        'least',
      ),
    ];
  if (!from) return [];
  const measured = (entry: CompareEntry): number | null => {
    const place = (entry.coords ?? {}) as Partial<
      Record<'x' | 'y' | 'z', unknown>
    >;
    const [x, y, z] = [finite(place.x), finite(place.y), finite(place.z)];
    return x === null || y === null || z === null
      ? null
      : apart({ x, y, z }, from.place);
  };
  return [numeric(`Distance from ${from.from}`, measured, words, 'least')];
}

export function compareCsv(
  entries: readonly CompareEntry[],
  options?: CompareMetricOptions,
): string {
  const quote = (value: string | number) => {
    const safe =
      typeof value === 'string' && /^[=+\-@\t\r]/.test(value)
        ? `'${value}`
        : String(value);
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [
    ['What', ...entries.map((entry) => entry.name)],
    ...buildCompareRows(entries, options).map((row) => [
      row.label.startsWith('Distance from ') ? `${row.label} ly` : row.label,
      ...row.cells.map((cell) => cell.csvValue),
    ]),
  ]
    .map((row) => row.map(quote).join(','))
    .join('\r\n');
}
