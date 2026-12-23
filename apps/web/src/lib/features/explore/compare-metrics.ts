import type { SystemEconomies } from '$lib/api/client';
import {
  snapshotDistanceReference,
  type CompareEntry,
} from '$lib/persistence/storage';
import { securityInGame } from '$lib/domain/game-words';
import {
  allCounted,
  type CountedSlots,
} from '$lib/features/plan/counted-slots';
import { ECONOMY_NAMES } from './economy-state';
import { amount, economyLabel } from './economy-words';

export const COMPARE_MAX = 6;
const UNKNOWN = 'Unknown';

export interface CompareCell {
  display: string;
  csvValue: string | number;
  best: boolean;
}

export interface CompareMetricRow {
  label: string;
  cells: CompareCell[];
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
  /** The slots the member counted in each system, where they did. */
  counted?: Readonly<Record<string, CountedSlots | null>>;
}

export const CLAIM_ROW = 'Can I claim it?';
export const SAVED_ROW = 'Saved on';

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function comparableDistance(entries: readonly CompareEntry[]): boolean {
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

export function buildCompareNotes(entries: readonly CompareEntry[]): string[] {
  if (entries.length === 0) return [];
  return comparableDistance(entries)
    ? []
    : [
        'Distances not compared: they were measured from different systems, or the system is not known.',
      ];
}

function population(entry: CompareEntry): string {
  const value = finite(entry.population);
  if (value === null || value < 0) return 'Unknown';
  if (value === 0) {
    return entry.is_colonised === true || entry.is_being_colonised === true
      ? 'Population unknown'
      : 'Uninhabited';
  }
  if (value >= 1_000_000_000) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1e3).toFixed(1)}K`;
  return String(value);
}

function status(entry: CompareEntry): string {
  const inhabitants = finite(entry.population);
  if (entry.is_colonised === true || (inhabitants !== null && inhabitants > 0))
    return 'Colonised';
  if (entry.is_being_colonised === true) return 'Colonising';
  if (entry.is_colonised === false || inhabitants === 0) return 'Available';
  return 'Unknown';
}

/** Normalize legacy snapshots at the display boundary without changing stored data. */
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
      value === null ? UNKNOWN : String(value),
    higherIsBetter = true,
  ): CompareMetricRow => {
    const values = entries.map((entry) => finite(extract(entry)));
    const known = values.filter((value): value is number => value !== null);
    // One measured value cannot establish a winner against unknowns. All-equal
    // values need no annotation; tied best values otherwise receive equal credit.
    const hasComparison = known.length >= 2 && new Set(known).size > 1;
    const best = hasComparison
      ? higherIsBetter
        ? Math.max(...known)
        : Math.min(...known)
      : null;
    return {
      label,
      cells: values.map((value, index) => ({
        display: render(value, entries[index]),
        csvValue: value ?? UNKNOWN,
        best: value !== null && best !== null && value === best,
      })),
    };
  };
  return [
    plain(CLAIM_ROW, (entry) => options?.claims?.[entry.id64] ?? UNKNOWN),
    ...economyRows(
      entries,
      options?.economies ?? {},
      options?.counted ?? {},
      plain,
      numeric,
    ),
    ...(entries.some((entry) => 'distance_captured_at' in entry)
      ? [
          plain('Distance measured on', (entry) =>
            formatCaptureTime(
              'distance_captured_at' in entry
                ? entry.distance_captured_at
                : snapshotCapturedAt(entry),
            ),
          ),
        ]
      : []),
    plain(SAVED_ROW, (entry) => formatCaptureTime(snapshotCapturedAt(entry))),
  ];
}

type PlainRow = (
  label: string,
  render: (entry: CompareEntry) => string,
) => CompareMetricRow;
type NumericRow = (
  label: string,
  extract: (entry: CompareEntry) => unknown,
  render?: (value: number | null, entry: CompareEntry) => string,
  higherIsBetter?: boolean,
) => CompareMetricRow;

/** What was saved with each system beside its economies. */
function factRows(
  plain: PlainRow,
  count: (label: string, key: string) => CompareMetricRow,
): CompareMetricRow[] {
  return [
    plain('Population', population),
    plain('Status', status),
    plain(
      'Main star',
      (entry) =>
        text(entry.main_star_subtype) ?? text(entry.main_star_type) ?? UNKNOWN,
    ),
    plain('Security', (entry) => {
      const level = text(entry.security);
      return level === null
        ? UNKNOWN
        : securityInGame(level, (finite(entry.population) ?? 0) > 0);
    }),
    plain('Allegiance', (entry) => text(entry.allegiance) ?? UNKNOWN),
    count('ELW', 'elw_count'),
    count('Water worlds', 'ww_count'),
    count('Ammonia', 'ammonia_count'),
    count('Terraformable', 'terraformable_count'),
    count('Landable', 'landable_count'),
    count('Bio signals', 'bio_signal_total'),
    count('Geo signals', 'geo_signal_total'),
  ];
}

/**
 * With Find by economy (ratings rebuild, step 7): each of the seven
 * economies, what it adds up to at the body that suits it best, as Inspect's
 * table has it; the room; then what was saved with each system. The old
 * scores and colony types are not shown, and a row with nothing known for
 * any system is left out.
 */
function economyRows(
  entries: readonly CompareEntry[],
  economies: Readonly<Record<string, CompareEconomies>>,
  counted: Readonly<Record<string, CountedSlots | null>>,
  plain: PlainRow,
  numeric: NumericRow,
): CompareMetricRow[] {
  const of = (entry: CompareEntry): CompareEconomies =>
    economies[entry.id64] ?? { state: 'loading' };
  const answer = (entry: CompareEntry) => {
    const known = of(entry);
    return known.state === 'available' ? known.answer : null;
  };
  const missing = (entry: CompareEntry): string => {
    const known = of(entry);
    return known.state === 'loading'
      ? 'Loading…'
      : known.state === 'unknown'
        ? 'No facts kept'
        : UNKNOWN;
  };
  const pickOf = (entry: CompareEntry, economy: string) =>
    answer(entry)?.card.picks.find((pick) => pick.economies[0] === economy) ??
    null;
  const room = (entry: CompareEntry) => answer(entry)?.card.room ?? null;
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
  const rows = [
    ...ECONOMY_NAMES.map((economy) =>
      numeric(
        economyLabel(economy),
        (entry) => pickOf(entry, economy)?.numbers[0]?.ground_part,
        (value, entry) => {
          const pick = pickOf(entry, economy);
          if (pick && value !== null)
            return `Up to ${amount(value)} at ${pick.body.name}`;
          return answer(entry) ? 'No body suits it' : missing(entry);
        },
      ),
    ),
    plain('Bodies known', (entry) => {
      const known = room(entry);
      if (!known) return missing(entry);
      return known.bodies_total === null || known.bodies_total === undefined
        ? String(known.bodies_known)
        : `${known.bodies_known} of ${known.bodies_total}`;
    }),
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
          value === null ? missing(entry) : String(value),
        ),
    ),
    plain('Orbital slots, whole system', (entry) => {
      const known = room(entry);
      return withMine(
        entry,
        'orbital',
        !known
          ? missing(entry)
          : known.orbital_slots
            ? `${known.orbital_slots.low} to ${known.orbital_slots.high}`
            : 'Very uncertain',
      );
    }),
    ...(comparableDistance(entries)
      ? [
          numeric(
            distanceReferenceLabel(entries[0])!,
            snapshotDistance,
            (value) => (value === null ? UNKNOWN : `${value.toFixed(2)} LY`),
            false,
          ),
        ]
      : []),
  ];
  const facts = factRows(plain, (label, key) =>
    numeric(label, (entry) => {
      const value = finite(entry[key]);
      return value !== null && value >= 0 ? value : null;
    }),
  ).filter((row) => row.cells.some((cell) => cell.display !== UNKNOWN));
  return [...rows, ...facts];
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
    ['Metric', ...entries.map((entry) => entry.name)],
    ...buildCompareRows(entries, options).map((row) => [
      row.label.startsWith('Distance from ') ? `${row.label} LY` : row.label,
      ...row.cells.map((cell) => cell.csvValue),
    ]),
  ]
    .map((row) => row.map(quote).join(','))
    .join('\r\n');
}
